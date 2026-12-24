import java.io.File

plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("org.jetbrains.kotlin.plugin.compose")
  id("org.jetbrains.kotlin.plugin.serialization")
}

// The private release key lives in the repo's gitignored secrets/ (never Expo's public debug key).
val secrets = rootProject.file("../../secrets")
val storePass = File(secrets, "android-keystore.pass").takeIf { it.exists() }?.readText()?.trim()

android {
  namespace = "com.example.lifeos"
  compileSdk = 36
  defaultConfig {
    applicationId = "com.example.lifeos"
    minSdk = 29
    targetSdk = 36
    // scripts/build-android.sh passes a version code that only goes up.
    versionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 1
    versionName = "1.0"
  }
  signingConfigs {
    create("release") {
      if (storePass != null) {
        storeFile = File(secrets, "android-release.jks")
        storePassword = storePass
        keyAlias = "lifeos"
        keyPassword = storePass
      }
    }
  }
  buildTypes {
    release {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      signingConfig = signingConfigs.getByName("release")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  kotlinOptions { jvmTarget = "17" }
  buildFeatures { compose = true; buildConfig = true }
}

dependencies {
  val bom = platform("androidx.compose:compose-bom:2025.06.00")
  implementation(bom)
  implementation("androidx.compose.ui:ui")
  implementation("androidx.compose.foundation:foundation")
  implementation("androidx.compose.material3:material3")
  implementation("androidx.compose.material:material-icons-extended")
  implementation("androidx.activity:activity-compose:1.10.1")
  implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.1")
  implementation("androidx.appcompat:appcompat:1.7.0")
  implementation("androidx.core:core-ktx:1.16.0")
  implementation("androidx.webkit:webkit:1.14.0")
  implementation("androidx.work:work-runtime-ktx:2.10.1")
  implementation("com.squareup.okhttp3:okhttp:4.12.0")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
  implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")
  implementation("com.google.zxing:core:3.5.3")
  implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
  implementation("com.github.aesrael.agent-webview-android:agent-webview:26c2694")
}
