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
