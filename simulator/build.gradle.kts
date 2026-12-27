plugins {
    kotlin("multiplatform") version "2.4.21"
    kotlin("plugin.serialization") version "2.4.21"
}
repositories { mavenCentral() }

val upstream = file("../../umasim")
val revision = "c4a32d50ea0bb03dc75ff3ea93e81a80fd6f8956"
check(providers.exec {
    workingDir(upstream)
    commandLine("git", "rev-parse", "HEAD")
}.standardOutput.asText.get().trim() == revision)

kotlin {
    jvm {
        compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21) }
    }
    sourceSets.commonMain {
        kotlin.srcDir(upstream.resolve("core/src/commonMain/kotlin"))
        kotlin.srcDir(upstream.resolve("utility/src/commonMain/kotlin"))
        kotlin.exclude("**/utility/settings.kt", "**/utility/network.kt")
        dependencies {
            implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.12.0")
            implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
        }
    }
}

tasks.register<Sync>("installDist") {
    into(layout.buildDirectory.dir("install/career"))
    into("lib") {
        from(tasks.named("jvmJar"))
        from(configurations["jvmRuntimeClasspath"])
    }
    from(upstream.resolve("data")) {
        include("chara.txt", "support_card.txt", "team_member.txt", "goal_race.txt", "race.txt")
        into("data")
    }
    from("LICENSE")
}
