package fyi.kuijper.throwback.mcp

import fyi.kuijper.throwback.onedrive.DesktopDrive
import fyi.kuijper.throwback.onedrive.OneDriveAuth
import io.modelcontextprotocol.kotlin.sdk.server.Server
import io.modelcontextprotocol.kotlin.sdk.server.ServerOptions
import io.modelcontextprotocol.kotlin.sdk.server.StdioServerTransport
import io.modelcontextprotocol.kotlin.sdk.types.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.io.asSink
import kotlinx.io.asSource
import kotlinx.io.buffered
import kotlinx.serialization.json.*
import java.io.InputStream
import java.io.OutputStream
import java.io.PrintStream
import java.nio.file.Path
import java.util.Base64
import kotlin.system.exitProcess

fun main(args: Array<String>) {
    try {
        when (args.toList()) {
            listOf("configure") -> DesktopDrive.configure()
            listOf("disconnect") -> DesktopDrive.disconnect()
            emptyList<String>(), listOf("serve") -> stdio {
                Session(DesktopDrive.open(), Path.of(System.getProperty("user.home"), ".throwback-mcp"))
            }
            else -> {
                System.err.println("Usage: throwback-photos [configure|serve|disconnect]")
                exitProcess(2)
            }
        }
    } catch (_: Exception) {
        System.err.println("Throwback could not complete the command. Check your connection and local configuration.")
        exitProcess(1)
    }
}

// Some SDK dependencies print startup diagnostics. Only the transport may write to stdout.
internal fun stdio(open: () -> Session) {
    val protocol = System.out
    System.setOut(PrintStream(OutputStream.nullOutputStream()))
    serve(System.`in`, protocol, open)
}

internal fun serve(input: InputStream, output: OutputStream, open: () -> Session) = runBlocking {
    val server = Server(Implementation("throwback-photos", "1.0.0"),
        ServerOptions(capabilities = ServerCapabilities(tools = ServerCapabilities.Tools(listChanged = false))))
    val lock = Mutex()
    val session by lazy(open)
    for (tool in operations) {
        server.addTool(tool.name, tool.description, tool.input, outputSchema = tool.output,
            toolAnnotations = ToolAnnotations(readOnlyHint = tool.readOnly)) { request ->
            try {
                val args = request.arguments ?: JsonObject(emptyMap())
                tool.validate(args)
                withContext(Dispatchers.IO) {
                    lock.withLock {
                        val answer = session.call(tool.name, args)
                        CallToolResult(
                            content = buildList {
                                add(TextContent(answer.data.toString()))
                                answer.image?.let { add(ImageContent(Base64.getEncoder().encodeToString(it), "image/jpeg")) }
                            },
                            structuredContent = answer.data, isError = false,
                        )
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val code = when (e) {
                    is ToolError -> e.code
                    is OneDriveAuth.ReauthRequired -> "onedrive_reconfigure_required"
                    else -> "unavailable_or_changed"
                }
                val error = buildJsonObject { put("error", code) }
                CallToolResult(content = listOf(TextContent(error.toString())), isError = true)
            }
        }
    }
    val transport = StdioServerTransport(input.asSource().buffered(), output.asSink().buffered())
    val closed = CompletableDeferred<Unit>()
    transport.onClose { closed.complete(Unit) }
    try {
        server.createSession(transport)
        closed.await()
    } finally {
        server.close()
    }
}
