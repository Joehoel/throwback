import it.krzeminski.snakeyaml.engine.kmp.api.Load
import java.io.File
import org.junit.Assert.*
import org.junit.Test

class InfrastructurePolicyTest {
    @Test fun onlyApprovedMainDeploymentsCanRequestCloudTokens() {
        val workflow = Load().loadOne(File(".github/workflows/infrastructure.yml").readText()) as Map<*, *>
        assertEquals(setOf("pull_request", "workflow_dispatch", "push"), (workflow["on"] as Map<*, *>).keys)
        assertEquals(mapOf("contents" to "read"), workflow["permissions"])
        assertFalse("secrets." in workflow.toString())
        val jobs = workflow["jobs"] as Map<*, *>
        assertEquals(setOf("verify", "deploy"), jobs.keys)
        val verify = jobs["verify"] as Map<*, *>
        assertFalse("environment" in verify || "permissions" in verify)
        val deploy = jobs["deploy"] as Map<*, *>
        assertEquals("verify", deploy["needs"])
        assertEquals("throwback-infra", deploy["environment"])
        assertEquals(mapOf("contents" to "read", "id-token" to "write"), deploy["permissions"])
        assertEquals(
            "github.event_name != 'pull_request' && github.ref == 'refs/heads/main' && vars.THROWBACK_DEPLOY_SUBJECT != ''",
            deploy["if"],
        )
    }

    @Test fun everyWorkflowPinsItsActions() {
        val workflows = checkNotNull(File(".github/workflows").listFiles()).filter { it.extension in setOf("yml", "yaml") }
        val actions = workflows.flatMap { file ->
            val jobs = (Load().loadOne(file.readText()) as Map<*, *>)["jobs"] as Map<*, *>
            jobs.values.flatMap { job -> listOf(job) + (job as Map<*, *>)["steps"].let { it as? List<*> }.orEmpty() }
        } + File(".github/actions").walk().filter { it.name == "action.yml" }.flatMap { file ->
            ((Load().loadOne(file.readText()) as Map<*, *>)["runs"] as Map<*, *>)["steps"] as List<*>
        }
        val used = actions.mapNotNull { (it as Map<*, *>)["uses"] as? String }
        // An action in this repository comes from the same commit. The actions it uses are checked here too.
        val (local, external) = used.partition { it.startsWith("./.github/actions/") }
        assertTrue(local.isNotEmpty() && external.any { "android-emulator-runner" in it })
        for (action in external) assertTrue("Pin $action to a full commit", action.matches(Regex(".+@[0-9a-f]{40}")))
    }
}
