plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    application
}

kotlin { jvmToolchain(21) }

application {
    applicationName = "throwback-photos"
    mainClass = "fyi.kuijper.throwback.mcp.MainKt"
}

dependencies {
    implementation(project(":core"))
    implementation(project(":onedrive"))
    implementation(project(":tv"))
    implementation(libs.org.json)
    implementation(libs.commons.text)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.metadata.extractor)
    implementation(libs.xmpcore)
    implementation(libs.mcp.server)
    runtimeOnly(libs.slf4j.nop)
    testImplementation(libs.junit)
}
