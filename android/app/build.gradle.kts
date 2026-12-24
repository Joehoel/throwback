plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.room)
}

// Versie: bij een release komt 'ie uit de v-tag (RELEASE_TAG, bv. "v1.2.0"); lokaal/CI een dev-fallback.
// versionCode wordt monotoon afgeleid van semver: MAJOR*10000 + MINOR*100 + PATCH (v1.2.0 -> 10200).
val releaseTag: String? = System.getenv("RELEASE_TAG") ?: (findProperty("releaseTag") as String?)
val releaseSemver: String? = releaseTag?.removePrefix("v")?.takeIf { Regex("""\d+\.\d+\.\d+""").matches(it) }
if (releaseTag != null && releaseSemver == null) {
    error("RELEASE_TAG '$releaseTag' is geen vMAJOR.MINOR.PATCH")
}
val appVersionName: String = releaseSemver ?: "0.0.0-dev"
val appVersionCode: Int = releaseSemver?.split(".")?.let { (maj, min, patch) ->
    maj.toInt() * 10000 + min.toInt() * 100 + patch.toInt()
} ?: 1

android {
    namespace = "fyi.kuijper.throwback"
    compileSdk {
        version = release(37) {
            minorApiLevel = 2
        }
    }

    defaultConfig {
        applicationId = "fyi.kuijper.throwback"
        minSdk = 26
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        targetSdk = 37
        versionCode = appVersionCode
        versionName = appVersionName
    }

    buildTypes {
        debug {
            // Device tests must never replace a personal installation or inherit its OneDrive session.
            if (providers.gradleProperty("tvTest").isPresent) applicationIdSuffix = ".fixture"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Gradle never receives a production key. CI hands the unsigned APK to an isolated signer.
            signingConfig = if (providers.gradleProperty("unsignedRelease").isPresent) null
                else signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true // Report this APK’s version in the control socket response.
    }
}

// Fail before Gradle installs the APK if a connected test was invoked without isolation.
if (!providers.gradleProperty("tvTest").isPresent) {
    tasks.matching { it.name == "connectedDebugAndroidTest" }.configureEach {
        doFirst { error("Device tests require -PtvTest. See docs/tv-testing.md") }
    }
}

tasks.withType<Test>().configureEach {
    // BackupRulesTest reads the manifest and the resources referenced by the application.
    inputs.file("src/main/AndroidManifest.xml")
    inputs.dir("src/main/res/xml")
}

room {
    // Geëxporteerde schema's per versie; de basis voor Auto Migrations en build-verificatie.
    schemaDirectory("$projectDir/schemas")
}

dependencies {
    implementation(project(":core"))
    implementation(project(":onedrive"))
    implementation(project(":remote"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.tv.material)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.zxing.core)
    implementation(libs.commons.text)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.coroutines.android)
    // Keep Lifecycle's serialization runtime compatible with Room's schema reader in androidTest.
    implementation(platform(libs.kotlinx.serialization.bom))
    implementation(libs.coil)
    implementation(libs.coil.network.okhttp)
    implementation(libs.androidx.room.runtime)
    ksp(libs.androidx.room.compiler)
    implementation(libs.androidx.compose.animation)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.org.json)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.room.testing)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
