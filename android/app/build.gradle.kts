import java.util.Properties
import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// One version for both builds: package.json is the source of truth, so a
// desktop release and an Android release can never drift apart.
val packageJson = JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>
val appVersionName = packageJson["version"] as String
val versionParts = appVersionName.split(".").map { it.toIntOrNull() ?: 0 }
val appVersionCode = versionParts[0] * 10000 + versionParts[1] * 100 + versionParts[2]

android {
    namespace = "com.streambert.tv"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "com.streambert.tv"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = appVersionCode
        versionName = appVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        // The release key comes from android/keystore.properties (never
        // committed) or from the STREAMBERT_KEYSTORE_* environment variables
        // a CI job sets. Without a key the release build stops instead of
        // producing an APK nobody can install.
        create("release") {
            val props = Properties()
            val file = rootProject.file("keystore.properties")
            if (file.exists()) {
                file.inputStream().use { props.load(it) }
            }
            val storePath = props.getProperty("storeFile") ?: System.getenv("STREAMBERT_KEYSTORE_FILE")
            if (!storePath.isNullOrBlank()) {
                storeFile = rootProject.file(storePath)
                storePassword = props.getProperty("storePassword") ?: System.getenv("STREAMBERT_KEYSTORE_PASSWORD")
                keyAlias = props.getProperty("keyAlias") ?: System.getenv("STREAMBERT_KEY_ALIAS")
                keyPassword = props.getProperty("keyPassword") ?: System.getenv("STREAMBERT_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module", "META-INF/AL2.0", "META-INF/LGPL2.1")
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

// A release APK without a signature cannot be installed, so the packaging
// task stops and says what is missing instead of shipping it.
val releaseSigningConfigured = android.signingConfigs.getByName("release").storeFile != null
val checkReleaseSigning = tasks.register("checkReleaseSigning") {
    doLast {
        if (!releaseSigningConfigured) {
            throw GradleException(
                "release signing is not configured: add android/keystore.properties " +
                    "(storeFile, storePassword, keyAlias, keyPassword) or set " +
                    "STREAMBERT_KEYSTORE_FILE, STREAMBERT_KEYSTORE_PASSWORD, " +
                    "STREAMBERT_KEY_ALIAS and STREAMBERT_KEY_PASSWORD",
            )
        }
    }
}
tasks.matching { it.name == "assembleRelease" || it.name == "packageRelease" || it.name == "bundleRelease" }
    .configureEach { dependsOn(checkReleaseSigning) }

// The TV web bundle is produced by `npm run build:tv` on the build host and
// synced into a generated assets directory. The task declares its inputs so a
// stale or missing bundle fails the build instead of shipping.
val tvWebDir = rootProject.file("../build/tv-web")
val generatedAssets = layout.buildDirectory.dir("generated/tvAssets")

android.sourceSets.getByName("main").assets.srcDir(generatedAssets)

val syncTvWeb = tasks.register<Sync>("syncTvWeb") {
    description = "Copies the built TV web bundle into the Android assets."
    group = "build"
    from(tvWebDir)
    into(generatedAssets.map { it.dir("www") })
    doFirst {
        if (!tvWebDir.resolve("index.html").exists()) {
            throw GradleException("build/tv-web/index.html is missing - run `npm run build:tv` first")
        }
    }
}

val syncGuestAgent = tasks.register<Copy>("syncGuestAgent") {
    description = "Copies the injected guest agent into the Android assets."
    from(rootProject.file("../tv/guest-agent.js"))
    into(generatedAssets)
}

val syncHlsJs = tasks.register<Copy>("syncHlsJs") {
    description = "Copies hls.js for the app's own player page."
    from(rootProject.file("../node_modules/hls.js/dist/hls.min.js"))
    into(generatedAssets)
}

// Every task that reads the generated assets has to wait for the sync tasks.
// Gradle validates this and fails the build otherwise, and the lint model
// task reads them too.
tasks.configureEach {
    if (name.contains("Assets", ignoreCase = true) || name.contains("lint", ignoreCase = true)) {
        dependsOn(syncTvWeb, syncGuestAgent, syncHlsJs)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.webkit)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.rules)
    androidTestImplementation(libs.androidx.uiautomator)
}
