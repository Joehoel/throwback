import java.util.Properties

plugins { alias(libs.plugins.kotlin.jvm) }

kotlin { jvmToolchain(21) }
kotlin.compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
java.targetCompatibility = JavaVersion.VERSION_17

dependencies {
    api(project(":core"))
    implementation(libs.okhttp)
    implementation(libs.kotlinx.coroutines.core)
    // Android supplies its own org.json implementation.
    compileOnly(libs.org.json)
    testImplementation(libs.org.json)
    testImplementation(libs.junit)
}

// A release is reproducible from its reviewed commit. Local setup only replaces the public IDs.
val config = rootProject.layout.projectDirectory
val registrations = providers.fileContents(config.file("throwback.local.properties")).asText
    .orElse(providers.fileContents(config.file("throwback.properties")).asText)
val generateClients = tasks.register("generateClients") {
    val directory = layout.buildDirectory.dir("generated/clients")
    inputs.property("registrations", registrations)
    outputs.dir(directory)
    doLast {
        val legacy = "0bb9b8c8-a9e6-475d-b44f-74521e46aaf1"
        val ids = Properties().apply { load(registrations.get().reader()) }
        val tv = ids.getProperty("THROWBACK_TV_CLIENT_ID", "").lowercase()
        val mcp = ids.getProperty("THROWBACK_MCP_CLIENT_ID", "").lowercase()
        val guid = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")
        require(tv.matches(guid) && (mcp.isEmpty() || mcp.matches(guid)) && tv != mcp && mcp != legacy) {
            "Provide distinct, valid TV and MCP client IDs in throwback.local.properties."
        }
        directory.get().file("Clients.kt").asFile.writeText("""
            package fyi.kuijper.throwback.onedrive

            internal const val LEGACY_TV_ID = "$legacy"
            internal const val TV_CLIENT_ID = "$tv"
            internal const val MCP_CLIENT_ID = "$mcp"
        """.trimIndent())
    }
}
kotlin.sourceSets.main { kotlin.srcDir(generateClients) }
