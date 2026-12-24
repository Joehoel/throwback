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
        for (job in listOf(verify, deploy)) {
            for (step in job["steps"] as List<*>) {
                val action = (step as Map<*, *>)["uses"] as? String ?: continue
                assertTrue("Pin $action to a full commit", action.matches(Regex(".+@[0-9a-f]{40}")))
            }
        }
    }
}
