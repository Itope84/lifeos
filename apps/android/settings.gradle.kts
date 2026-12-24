pluginManagement {
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories {
    google()
    mavenCentral()
    maven("https://jitpack.io") { content { includeGroup("com.github.aesrael.agent-webview-android") } }
  }
}
rootProject.name = "LifeOS"
include(":app")
