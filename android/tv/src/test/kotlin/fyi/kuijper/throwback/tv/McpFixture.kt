package fyi.kuijper.throwback.tv

import fyi.kuijper.throwback.remote.*
import kotlinx.serialization.json.*
import java.io.OutputStream
import java.io.PrintStream
import java.nio.file.Files
import java.nio.file.Path

private val release = Release("v1.2.0", 1, "simulated")

/** Test-only MCP target. No network, Android device, desktop dialog, or real saved TV directory. */
internal class McpFixture(dir: Path) {
    val lounge = SimulatedTv("woonkamer", screen = Screen.SHOW)
    val bedroom = SimulatedTv("slaapkamer", screen = null)
    val kitchen = SimulatedTv("keuken", screen = null, apk = null)
    val televisions = listOf(lounge, bedroom, kitchen)
    private val devices = Devices(dir)
    private val releases = object : Releases {
        override fun latest() = release
        override fun download(release: Release, destination: Path) = error("No real downloads in evaluations")
    }
    val sdk = Throwback(devices, releases) { address ->
        televisions.single { it.name == address.host }
    }

    init {
        televisions.forEach { devices.save(SavedTv(it.name, Address(it.name, 5555), it.identity())) }
    }
}

internal class SimulatedTv(
    val name: String,
    private var screen: Screen?,
    var apk: ApkInfo? = ApkInfo(RELEASE_SIGNER, 10200, release.digest),
) : Link {
    val version get() = apk?.let { release.version }
    var versionReads = 0
    var opens = 0
    var position = 1
    var paused = false
    var settings = TvSettings(8, true, true)
    var loseNextReply = false
    val commands = mutableListOf<Action>()

    override fun identity() = name
    override fun version() = version.also { versionReads++ }
    override fun installedApk() = apk
    override fun open() {
        opens++
        if (screen == null) screen = Screen.SETUP
    }
    override fun install(apk: Path) = error("No installs in evaluations")
    override fun close() = Unit

    override fun exchange(command: Command): Reply {
        commands += command.action
        val current = screen ?: fail("control_unavailable", "App is closed.")
        if (current != Screen.SHOW && command.action !in listOf(Action.STATUS, Action.SETTINGS)) {
            return Reply(error = "show_not_ready")
        }
        when (command.action) {
            Action.STATUS -> Unit
            Action.PENDING_MARKS, Action.ACKNOWLEDGE_MARKS -> error("The TV MCP server cannot transfer private marks")
            Action.PHOTO_INDEX -> {
                val query = checkNotNull(command.index)
                val row = IndexedPhoto("a", "scan.jpg", "/Texel", "v1", "2001-02-03", 2001, 1998,
                    "IPTC.DateCreated", null, null, null, true, true, false)
                val match = query.filter in listOf("all", "current", "missing_description") && query.after.isEmpty()
                return Reply(index = IndexPage.bounded(false, IndexSummary(1, 0, 1, 0, 0),
                    if (match) listOf(row) else emptyList(), query.limit))
            }
            Action.PAUSE -> paused = true
            Action.RESUME -> paused = false
            Action.NEXT -> position++
            Action.PREVIOUS -> position--
            Action.SETTINGS -> with(checkNotNull(command.settings)) {
                settings = TvSettings(interval ?: settings.interval, shuffle ?: settings.shuffle, captions ?: settings.captions)
            }
        }
        if (loseNextReply && command.action in listOf(Action.NEXT, Action.PREVIOUS)) {
            loseNextReply = false
            fail("timeout", "Reply lost after moving.")
        }
        return Reply(TvStatus(
            checkNotNull(version), current, paused.takeIf { current == Screen.SHOW }, false, 42, settings,
        ))
    }
}

/** Run via :tv:evalMcp. Only the test process logs the simulated final state for the evaluator. */
fun main() {
    val stdout = System.out
    System.setOut(PrintStream(OutputStream.nullOutputStream()))
    val dir = Files.createTempDirectory("throwback-eval-")
    try {
        val fixture = McpFixture(dir)
        fixture.lounge.loseNextReply = System.getProperty("loseReply").toBoolean()
        serve(fixture.sdk, System.`in`, stdout)
        System.err.println(buildJsonObject {
            for (tv in fixture.televisions) putJsonObject(tv.name) {
                put("versionReads", tv.versionReads)
                put("opens", tv.opens)
                put("commands", Json.encodeToJsonElement(tv.commands))
                put("position", tv.position)
                put("paused", tv.paused)
                put("settings", Json.encodeToJsonElement(tv.settings))
            }
        })
    } finally {
        dir.toFile().deleteRecursively()
    }
}
