plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ksp) apply false
    alias(libs.plugins.room) apply false
}

// Keep repository tests and their dependencies separate from both products.
kotlin { jvmToolchain(21) }

dependencies {
    testImplementation(libs.junit)
    testImplementation(libs.snakeyaml.engine)
}

val repository = layout.projectDirectory.asFile.parentFile

tasks.test {
    workingDir(repository)
    inputs.file(repository.resolve(".github/workflows/release.yml"))
    inputs.file(repository.resolve(".github/workflows/infrastructure.yml"))
}

tasks.register("checkReleasePolicy") {
    group = "verification"
    description = "Check release permissions and run the tag guard in a temporary Git repository."
    dependsOn(tasks.test)
}

tasks.register("checkDocumentation") {
    group = "verification"
    description = "Check local links and repository paths in the README and documentation."
    val root = repository
    // Always check targets, including deleted files outside the documentation tree.
    doLast {
        val links = Regex("""\]\(([^)#\s]+)""")
        val paths = Regex("""`((?:scripts|docs|\.github|android)/[\w./-]+\.(?:md|py|ya?ml|sh|kt|kts))`""")
        val docs = root.resolve("docs").walkTopDown().filter { it.isFile && it.extension == "md" }
        val missing = mutableListOf<String>()
        for (page in sequenceOf(root.resolve("README.md")) + docs) {
            val text = page.readText()
            for ((link) in links.findAll(text).map { it.destructured }) {
                if (':' !in link && !page.resolveSibling(link).exists()) {
                    missing += "${page.relativeTo(root)} links to $link"
                }
            }
            for ((path) in paths.findAll(text).map { it.destructured }) {
                if (!root.resolve(path).isFile) missing += "${page.relativeTo(root)} refers to $path"
            }
        }
        check(missing.isEmpty()) { missing.joinToString("\n") }
    }
}

tasks.register("verify") {
    dependsOn(":core:test", ":onedrive:test", ":mcp:test", ":mcp:installDist")
    group = "verification"
    description = "Run repository checks, unit tests, Android lint, APK checks and desktop packaging."
    dependsOn("checkDocumentation", "checkReleasePolicy")
    dependsOn(":app:test", ":remote:test", ":tv:test", ":app:lintDebug")
    // testApks also assembles the app and instrumentation debug APKs.
    dependsOn(":tv:testApks", ":tv:bundleCli")
}
