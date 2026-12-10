pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
    plugins {
        id("org.jetbrains.intellij.platform") version "2.20.1"
    }
}

rootProject.name = "slidepix-jetbrains"
include("bridge", "plugin")
