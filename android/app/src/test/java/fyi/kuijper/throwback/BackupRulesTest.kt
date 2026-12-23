package fyi.kuijper.throwback

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import javax.xml.xpath.XPathFactory
import org.junit.Assert.assertEquals
import org.junit.Test
import org.w3c.dom.Element

class BackupRulesTest {
    private val main = File("src/main")
    private val parser = DocumentBuilderFactory.newInstance().apply {
        isNamespaceAware = true
        setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
    }.newDocumentBuilder()
    private val xpath = XPathFactory.newInstance().newXPath()

    @Test
    fun `the index and OneDrive session stay out of backups and device transfers`() {
        val manifest = parser.parse(main.resolve("AndroidManifest.xml"))
        val app = manifest.getElementsByTagName("application").item(0) as Element
        fun attribute(name: String) = app.getAttributeNS("http://schemas.android.com/apk/res/android", name)
        assertEquals("false", attribute("allowBackup"))

        fun checkRules(name: String, vararg modes: String) {
            val resource = attribute(name).removePrefix("@")
            val rules = parser.parse(main.resolve("res/$resource.xml"))
            for (mode in modes) {
                for ((domain, path) in listOf("database" to ".", "sharedpref" to "throwback_onedrive.xml")) {
                    val rule = "$mode/exclude[@domain='$domain' and @path='$path']"
                    assertEquals("$resource must include $rule", "true", xpath.evaluate("boolean($rule)", rules))
                }
            }
        }

        checkRules("fullBackupContent", "/full-backup-content")
        checkRules("dataExtractionRules", "/data-extraction-rules/cloud-backup", "/data-extraction-rules/device-transfer")
    }
}
