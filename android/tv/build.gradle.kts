plugins {
    alias(libs.plugins.kotlin.jvm)
    application
}

kotlin { jvmToolchain(21) }

val cliName = "throwback"

application {
    applicationName = cliName
    mainClass = "fyi.kuijper.throwback.tv.MainKt"
}

dependencies {
    api(project(":remote"))
    implementation(libs.kadb.client)
    implementation(libs.kadb.mdns)
    runtimeOnly(libs.conscrypt)
    implementation(libs.mcp.server)
    implementation(libs.apksig)
    runtimeOnly(libs.slf4j.nop)
    testImplementation(libs.junit)
}

// Exercise the real stdio server with simulated TVs. Test classes stay out of distribution ZIPs.
tasks.register<JavaExec>("evalMcp") {
    group = "verification"
    description = "Run a local MCP evaluation against three simulated TVs."
    classpath = sourceSets.test.get().runtimeClasspath
    mainClass = "fyi.kuijper.throwback.tv.McpFixtureKt"
    standardInput = System.`in`
    systemProperty("java.awt.headless", "true")
    systemProperty("loseReply", providers.gradleProperty("loseReply").isPresent)
}

tasks.test {
    systemProperty("java.awt.headless", "true")
    exclude("**/ApkIntegrationTest.class")
}

// Keep ordinary desktop tests independent of the Android build. CI also checks the real APKs offline.
tasks.register<Test>("testApks") {
    group = "verification"
    description = "Verify real debug APKs against simulated TV installations."
    dependsOn(":app:assembleDebug", ":app:assembleDebugAndroidTest")
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    include("**/ApkIntegrationTest.class")
    val apks = rootProject.layout.projectDirectory.dir("app/build/outputs/apk")
    val app = apks.file("debug/app-debug.apk").asFile
    val other = apks.file("androidTest/debug/app-debug-androidTest.apk").asFile
    inputs.files(app, other)
    systemProperty("appApk", app)
    systemProperty("testApk", other)
    systemProperty("java.awt.headless", "true")
}

// Use the same JDK for compiling and shipping the tool. Android and the desktop runtime stay separate.
val jdk = javaToolchains.launcherFor { languageVersion = JavaLanguageVersion.of(21) }
val runtimeDir = layout.buildDirectory.dir("runtime")
val linkRuntime = tasks.register<Exec>("linkRuntime") {
    val windows = System.getProperty("os.name").startsWith("Windows")
    val executableName = if (windows) "jlink.exe" else "jlink"
    executable(jdk.get().metadata.installationPath.file("bin/$executableName"))
    args(
        "--add-modules", "java.desktop,java.logging,java.management,java.naming,java.net.http,java.sql,jdk.crypto.ec,jdk.net,jdk.unsupported",
        "--strip-debug", "--no-header-files", "--no-man-pages", "--output", runtimeDir.get().asFile,
    )
    outputs.dir(runtimeDir)
    doFirst { runtimeDir.get().asFile.deleteRecursively() }
}

tasks.register<Zip>("bundleCli") {
    val os = System.getProperty("os.name").substringBefore(' ').lowercase()
    val arch = System.getProperty("os.arch")
    archiveFileName.set("$cliName-$os-$arch.zip")
    into(cliName) {
        into("lib") { from(tasks.jar, configurations.runtimeClasspath) }
        from(linkRuntime) { into("runtime") }
        from("src/bundle")
        eachFile {
            if (name in setOf(cliName, "java", "keytool", "jspawnhelper")) {
                permissions { unix("rwxr-xr-x") }
            }
        }
    }
}
