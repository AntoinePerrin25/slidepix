plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.intellij.platform")
}

group = "com.slidepix"
version = "0.3.0"

kotlin {
    jvmToolchain(21)
}

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    implementation(project(":bridge"))
    intellijPlatform {
        intellijIdeaCommunity("2025.1")
    }
}

intellijPlatform {
    pluginConfiguration {
        id = "com.slidepix.deck"
        name = "SlidePix"
        version = "0.3.0"
        ideaVersion {
            sinceBuild = "251"
            untilBuild = provider { null }
        }
    }
}

val runtimeDir = layout.buildDirectory.dir("slidepix-runtime")

val stageRuntime = tasks.register<Exec>("stageRuntime") {
    val output = runtimeDir
    outputs.dir(output)
    workingDir(rootProject.projectDir.parentFile)
    commandLine("node", "jetbrains/stage-runtime.mjs", output.get().asFile.absolutePath)
}

tasks.processResources {
    dependsOn(stageRuntime)
    from(runtimeDir) {
        into("slidepix-runtime")
    }
}
