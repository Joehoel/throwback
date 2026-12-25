package fyi.kuijper.throwback.onedrive

import fyi.kuijper.throwback.library.Entry
import fyi.kuijper.throwback.library.LibrarySource
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.awt.GraphicsEnvironment
import java.io.Console
import java.nio.file.Files
import java.nio.file.Path
import javax.swing.JOptionPane
import javax.swing.JPasswordField
import javax.swing.SwingUtilities

/** Configuration uses a local terminal only. An MCP process never reads credentials from stdin. */
object DesktopDrive {
    private val file = Path.of(System.getProperty("user.home"), ".throwback-mcp", "onedrive.bin")
    private val vault = DesktopVault(file)

    fun configure(): Unit = runBlocking {
        val console = checkNotNull(terminal()) { "Open an interactive terminal to link OneDrive." }
        val clientId = OneDriveAuth.desktopId ?: checkNotNull(console.readLine("Public MCP client ID (see docs/infrastructure.md): "))
        val write = console.readLine("Request Files.ReadWrite for approved JPEG edits? Type WRITE to enable [read only]: ") == "WRITE"
        val auth = OneDriveAuth.desktop(clientId.trim(), write)
        val code = auth.startDeviceCode()
        console.printf("Sign in at %s with code %s.%n", code.verificationUri, code.userCode)
        val tokens = auth.pollForTokens(code)
        val graph = OkHttpGraphHttp({ tokens.accessToken })
        val id = graph.account()
        val root = chooseFolder(console, graph, id.library)
        val images = console.readLine("Allow the agent to see photo previews in this folder? Type IMAGES to enable [off]: ") == "IMAGES"
        val password = checkNotNull(console.readPassword("New local passphrase (at least 12 characters): "))
        var repeat: CharArray? = null
        try {
            require(password.size >= 12)
            repeat = console.readPassword("Repeat passphrase: ")
            check(password.contentEquals(repeat))
            vault.configure(id, root, images, auth, checkNotNull(tokens.refreshToken), password)
        } finally {
            repeat?.fill('\u0000')
            password.fill('\u0000')
        }
        console.printf("OneDrive connected. Previews: %s. Write permission: %s.%n", images, write)
    }

    fun disconnect() = vault.disconnect()

    fun open(): LibrarySource {
        check(Files.isRegularFile(file)) { "Configure OneDrive first." }
        val grant = vault.unlock(askPassword())
        val lock = Mutex()
        var tokens: OneDriveAuth.Tokens? = null
        suspend fun accessToken(): String = lock.withLock {
            val current = tokens
            if (current != null && current.expiresAtMillis > System.currentTimeMillis()) return@withLock current.accessToken
            val previous = grant.refreshToken()
            val fresh = grant.auth.refresh(previous)
            fresh.refreshToken?.let { grant.rotate(previous, it) }
            tokens = fresh
            fresh.accessToken
        }
        return DesktopLibrary(grant.id, grant.root, grant.images, grant.auth.writable,
            active = grant::checkActive, token = ::accessToken)
    }

    // JDK 22 to 24 also return a console when stdin is a pipe. For serve that is the MCP stream itself.
    // Older versions lack isTerminal and only return an interactive console.
    private fun terminal(): Console? = System.console()?.takeIf { console ->
        Console::class.java.methods.find { it.name == "isTerminal" }?.invoke(console) != false
    }

    private fun askPassword(): CharArray {
        terminal()?.let { return checkNotNull(it.readPassword("Local Throwback passphrase: ")) }
        check(!GraphicsEnvironment.isHeadless())
        var password: CharArray? = null
        SwingUtilities.invokeAndWait {
            val field = JPasswordField(24)
            val result = JOptionPane.showConfirmDialog(null, arrayOf("Local Throwback passphrase", field),
                "Unlock OneDrive for Throwback", JOptionPane.OK_CANCEL_OPTION, JOptionPane.PLAIN_MESSAGE)
            if (result == JOptionPane.OK_OPTION) password = field.password
            field.text = ""
        }
        return checkNotNull(password)
    }

    private suspend fun chooseFolder(console: Console, graph: GraphHttp, drive: String): String {
        val top = graph.getJson("/me/drive/root?%24select=id").getString("id")
        val path = mutableListOf<Entry>()
        var cursor: String? = null
        while (true) {
            val folder = path.lastOrNull()?.id ?: top
            val page = graph.children(drive, folder, cursor)
            val folders = page.entries.filter { it.folder }
            console.printf("%nOneDrive/%s%n", path.joinToString("/") { label(it) })
            folders.forEachIndexed { index, entry -> console.printf("%d. %s%n", index + 1, label(entry)) }
            val answer = checkNotNull(console.readLine("Folder number, [n]ext page, [b]ack, [s]elect current subfolder, [q]uit: "))
            cursor = null
            when (answer) {
                "q" -> error("Cancelled")
                "n" -> cursor = page.next
                "b" -> path.removeLastOrNull()
                "s" -> if (path.isNotEmpty()) return folder
                else -> answer.toIntOrNull()?.let { folders.getOrNull(it - 1) }?.let(path::add)
            }
        }
    }

    private fun label(folder: Entry) = folder.name.filterNot { it.isISOControl() || it.category == CharCategory.FORMAT }
}
