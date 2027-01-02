plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ksp) apply false
    alias(libs.plugins.room) apply false
}

// Keep repository tests and their dependencies separate from the Android application.
kotlin { jvmToolchain(21) }

dependencies {
    testImplementation(libs.junit)
    testImplementation(libs.snakeyaml.engine)
}

val repository = layout.projectDirectory.asFile.parentFile

tasks.test {
    workingDir(repository)
    inputs.dir(repository.resolve(".github"))
}

tasks.register("checkDocumentation") {
    group = "verification"
    description = "Check local links in the README and documentation."
    val root = repository
    // Always check targets, including deleted files outside the documentation tree.
    doLast {
        val links = Regex("""\]\(([^)#\s]+)""")
        val docs = root.resolve("docs").walkTopDown().filter { it.isFile && it.extension == "md" }
        val missing = mutableListOf<String>()
        for (page in sequenceOf(root.resolve("README.md")) + docs) {
            val text = page.readText()
            for ((link) in links.findAll(text).map { it.destructured }) {
                if (':' !in link && !page.resolveSibling(link).exists()) {
                    missing += "${page.relativeTo(root)} links to $link"
                }
            }
        }
        check(missing.isEmpty()) { missing.joinToString("\n") }
    }
}

tasks.register("verify") {
    group = "verification"
    description = "Run repository checks, Android tests, lint and APK builds."
    dependsOn("checkDocumentation", ":test", ":core:test", ":onedrive:test", ":remote:test")
    dependsOn(":app:test", ":app:lintDebug", ":app:assembleDebug", ":app:assembleDebugAndroidTest")
}
