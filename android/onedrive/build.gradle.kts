import java.util.Properties

plugins { alias(libs.plugins.kotlin.jvm) }

kotlin { jvmToolchain(21) }
kotlin.compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
java.targetCompatibility = JavaVersion.VERSION_17

dependencies {
    api(project(":core"))
    api(libs.okhttp)
    implementation(libs.commons.text)
    implementation(libs.kotlinx.coroutines.core)
    // Android supplies its own org.json implementation.
    compileOnly(libs.org.json)
    testImplementation(libs.org.json)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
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
        val ids = Properties().apply { load(registrations.get().reader()) }
        val tv = ids.getProperty("THROWBACK_TV_CLIENT_ID", "").lowercase()
        val guid = Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")
        require(tv.matches(guid)) { "Provide a valid TV client ID in throwback.local.properties." }
        directory.get().file("Clients.kt").asFile.writeText("""
            package fyi.kuijper.throwback.onedrive

            internal const val TV_CLIENT_ID = "$tv"
        """.trimIndent())
    }
}
kotlin.sourceSets.main { kotlin.srcDir(generateClients) }
