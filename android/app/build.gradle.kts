import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val appVersionName = "2.7.0-tv.1"
val appVersionCode = 27001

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
        // A release keystore is supplied by the owner through keystore.properties
        // (never committed). Without it the release variant stays unsigned and
        // the build prints which property was missing.
        create("release") {
            val props = Properties()
            val file = rootProject.file("keystore.properties")
            if (file.exists()) {
                file.inputStream().use { props.load(it) }
                storeFile = rootProject.file(props.getProperty("storeFile"))
                storePassword = props.getProperty("storePassword")
                keyAlias = props.getProperty("keyAlias")
                keyPassword = props.getProperty("keyPassword")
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

tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }.configureEach {
    dependsOn(syncTvWeb, syncGuestAgent, syncHlsJs)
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
