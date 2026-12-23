import io.sentry.android.gradle.extensions.InstrumentationFeature

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.room)
    alias(libs.plugins.sentry.android.gradle)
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
        targetSdk = 37
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = appVersionCode
        versionName = appVersionName
    }

    signingConfigs {
        // De echte release-key komt uit env (CI-secrets): de base64-keystore wordt naar een bestand
        // gedecodeerd en SIGNING_KEYSTORE_FILE wijst ernaar. Staat die env niet, dan valt de release
        // hieronder terug op de debug-key, zodat een lokale `assembleRelease` zonder secrets blijft werken.
        create("release") {
            System.getenv("SIGNING_KEYSTORE_FILE")?.let { path ->
                storeFile = file(path)
                storePassword = System.getenv("SIGNING_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SIGNING_KEY_ALIAS")
                keyPassword = System.getenv("SIGNING_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Signeer met de echte release-key als die in de omgeving staat (CI); anders met de debug-key
            // — genoeg om op ons eigen TV-kastje te sideloaden en in-place te upgraden.
            signingConfig = if (System.getenv("SIGNING_KEYSTORE_FILE") != null)
                signingConfigs.getByName("release")
            else
                signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        // Needed so Sentry init can read BuildConfig (environment/release/DEBUG); off by default in AGP 8+.
        buildConfig = true
    }
}

room {
    // Geëxporteerde schema's per versie; de basis voor Auto Migrations en build-verificatie.
    schemaDirectory("$projectDir/schemas")
}

sentry {
    // Org/project + auth token are only used to upload source context + ProGuard mappings on release
    // builds. The token is a SECRET — read it from the SENTRY_AUTH_TOKEN env var or a `sentryAuthToken`
    // entry in ~/.gradle/gradle.properties (both outside this repo); never commit it. Debug builds and
    // people without the token build fine — the upload steps just no-op.
    org = System.getenv("SENTRY_ORG") ?: "de-nieuwe-psalmberijming"
    projectName = System.getenv("SENTRY_PROJECT") ?: "throwback"
    authToken = System.getenv("SENTRY_AUTH_TOKEN") ?: (findProperty("sentryAuthToken") as String?)

    // Upload to Sentry is on by default but can be skipped per-build with -PsentryUpload=false — handy
    // for a quick local sideload that shouldn't depend on the auth token / project slug being set up.
    val uploadToSentry = !authToken.orNull.isNullOrBlank() && findProperty("sentryUpload") != "false"
    includeSourceContext = uploadToSentry
    autoUploadProguardMapping = uploadToSentry

    // Trace Room queries. The shared OkHttp client adds its own interceptor.
    tracingInstrumentation {
        enabled = true
        features = setOf(InstrumentationFeature.DATABASE)
    }
    autoInstallation {
        // We add the SDK + integrations explicitly via the version catalog; don't let the plugin inject them.
        enabled = false
    }
}

dependencies {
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
    implementation(libs.metadata.extractor)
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
    implementation(platform(libs.sentry.bom))
    implementation(libs.sentry.android)
    implementation(libs.sentry.okhttp)
    implementation(libs.sentry.kotlin.extensions)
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
