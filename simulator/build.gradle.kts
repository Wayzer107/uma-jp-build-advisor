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

// Extract the pinned JP track geometry, without linking the race engine.
val sourceTrack = upstream.resolve("race/src/commonMain/kotlin/io/github/mee1080/umasim/race/data/rawData.kt")
val geometry = layout.buildDirectory.file("geometry.json")
val extractTracks = tasks.register("extractTracks") {
    inputs.file(sourceTrack)
    outputs.file(geometry)
    doLast {
        val quotes = "\"".repeat(3)
        val data = sourceTrack.readText().substringAfter("rawCourseData = " + quotes).substringBefore(quotes).trim()
        check(data.startsWith("{") && data.endsWith("}"))
        geometry.get().asFile.writeText(data)
    }
}
tasks.register<Sync>("installDist") {
    dependsOn(extractTracks)
    from(geometry) { into("data") }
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
