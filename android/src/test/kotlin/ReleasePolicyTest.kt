import it.krzeminski.snakeyaml.engine.kmp.api.Load
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private typealias Mapping = Map<*, *>

private val workflow = Load().loadOne(File(".github/workflows/release.yml").readText()) as Mapping
private val jobs = workflow["jobs"] as Mapping
private val verify = jobs["verify"] as Mapping
private fun Mapping.steps() = (get("steps") as List<*>).map { it as Mapping }
private val guard = verify.steps().single { it["id"] == "guard" }
private fun expression(name: String) = "\${{ $name }}"

class ReleasePolicyTest {
    @Test
    fun `only the owner can release the reviewed main revision`() {
        assertEquals(setOf("workflow_dispatch"), (workflow["on"] as Mapping).keys)
        assertEquals(
            "github.ref == 'refs/heads/main' && github.actor == github.repository_owner && " +
                "github.triggering_actor == github.repository_owner",
            verify["if"],
        )
        assertEquals("bash", guard["shell"])
        assertEquals(expression("inputs.tag"), (guard["env"] as Mapping)["TAG"])
        assertEquals(expression("inputs.revision"), (guard["env"] as Mapping)["REVISION"])
        assertEquals(expression("steps.guard.outputs.tag_object"), (verify["outputs"] as Mapping)["tag_object"])
        val steps = verify.steps()
        val build = steps.first { "gradlew" in it["run"].toString() }
        assertTrue(steps.indexOf(guard) < steps.indexOf(build))
        assertEquals("android", build["working-directory"])
        assertEquals(expression("inputs.tag"), (build["env"] as Mapping)["RELEASE_TAG"])
        assertEquals(
            listOf("./gradlew verify", "./gradlew assembleRelease -PunsignedRelease"),
            build["run"].toString().trim().lines(),
        )
    }

    @Test
    fun `signing secrets and publishing permissions stay in separate jobs`() {
        assertEquals(setOf("verify", "cli", "device", "sign", "publish"), jobs.keys)
        assertEquals(mapOf("contents" to "read"), workflow["permissions"])
        assertFalse("secrets." in workflow.filterKeys { it != "jobs" }.toString())
        val sign = jobs["sign"] as Mapping
        val publish = jobs["publish"] as Mapping
        // Nothing is signed before the shrunk app has passed its tests on Android TV.
        assertEquals(listOf("verify", "device"), sign["needs"])
        assertEquals("verify", (jobs["device"] as Mapping)["needs"])
        assertTrue((jobs["device"] as Mapping).steps().any { it["uses"] == "./.github/actions/device-tests" })
        assertEquals("release", sign["environment"])
        assertEquals(emptyMap<String, String>(), sign["permissions"])
        assertFalse("checkout@" in sign.toString())
        assertFalse("gradlew" in sign.toString())
        assertEquals("verify", (jobs["cli"] as Mapping)["needs"])
        assertEquals(listOf("verify", "sign", "cli"), publish["needs"])
        assertEquals(mapOf("contents" to "write"), publish["permissions"])
        val release = publish.steps().single { "gh release create" in it["run"].toString() }
        val env = release["env"] as Mapping
        assertEquals(expression("inputs.tag"), env["TAG"])
        assertEquals(expression("needs.verify.outputs.tag_object"), env["TAG_OBJECT"])
        val script = release["run"] as String
        assertTrue("--verify-tag" in script)
        assertTrue("desktop/throwback-*.zip" in script)
        assertTrue("\$TAG_OBJECT" in script.substringBefore("gh release create"))
        for ((name, value) in jobs) {
            val job = value as Mapping
            if (name != "sign") {
                assertFalse("$name has an environment", "environment" in job)
                assertFalse("$name references secrets", "secrets." in job.toString())
            }
            if (name in setOf("verify", "cli", "device")) assertFalse("permissions" in job)
        }
    }
}

class ReleaseGuardTest {
    @get:Rule val repo = TemporaryFolder()

    // Do not inherit a developer's hooks, signing options or Git worktree when creating fixtures.
    private fun command(vararg args: String) = ProcessBuilder(*args).apply {
        directory(repo.root)
        redirectErrorStream(true)
        environment().keys.removeIf { it.startsWith("GIT_") || it.startsWith("GITHUB_") }
        environment()["GIT_CONFIG_GLOBAL"] = repo.root.resolve("empty.gitconfig").path
        environment()["GIT_CONFIG_NOSYSTEM"] = "1"
    }

    private fun git(vararg args: String): String {
        val process = command("git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", *args).start()
        val output = process.inputStream.bufferedReader().readText().trim()
        assertEquals(output, 0, process.waitFor())
        return output
    }

    private fun checkGuard(tag: String, revision: String, expectedObject: String? = null, sha: String = revision) {
        val output = repo.root.resolve("output").apply { writeText("") }
        val builder = command("bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", guard["run"] as String)
        builder.environment().putAll(mapOf(
            "TAG" to tag, "REVISION" to revision, "GITHUB_SHA" to sha, "GITHUB_OUTPUT" to output.name,
        ))
        val process = builder.start()
        val log = process.inputStream.bufferedReader().readText()
        assertEquals("Guard for $tag at $revision: $log", expectedObject != null, process.waitFor() == 0)
        assertEquals(expectedObject?.let { "tag_object=$it" }.orEmpty(), output.readText().trim())
    }

    @Test
    fun `the real guard accepts lightweight and annotated tags only on the confirmed main commit`() {
        git("init", "--quiet")
        git("commit", "--allow-empty", "-m", "verified")
        val main = git("rev-parse", "HEAD")
        git("update-ref", "refs/remotes/origin/main", main)
        git("tag", "v1.2.3")
        git("tag", "-a", "v1.2.4", "-m", "annotated")
        git("tag", "v210000.0.0")
        checkGuard("v210000.0.0", main, main)
        checkGuard("v1.2.3", main, main)
        checkGuard("v1.2.4", main, git("rev-parse", "refs/tags/v1.2.4"))
        checkGuard("v1.2.3", main, sha = "0".repeat(40))
        checkGuard("v1.2.5", main)
        for (invalid in listOf("v1.100.0", "v1.2.100", "v0.0.0", "v210000.0.1", "v01.2.3", "v1.2.3;exit")) {
            git("tag", invalid)
            checkGuard(invalid, main)
        }

        git("commit", "--allow-empty", "-m", "unverified")
        val other = git("rev-parse", "HEAD")
        git("tag", "v1.2.5")
        checkGuard("v1.2.5", other)
        checkGuard("v1.2.3", main)
        git("checkout", "--quiet", "--detach", main)
        checkGuard("v1.2.5", main)
        checkGuard("v1.2.3", other)
        git("tag", "-f", "v1.2.3", other)
        checkGuard("v1.2.3", main)
    }
}
