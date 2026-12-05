plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }

fun quoted(value: String) = "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""
val apiBase = providers.gradleProperty("saferideApiBaseUrl").orElse("https://example.invalid/api").get().trimEnd('/')
val webOrigin = providers.gradleProperty("saferideWebOrigin").orElse("https://example.invalid").get().trimEnd('/')

android {
    namespace = "com.saferide.driver"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.saferide.driver"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.7.0"
        buildConfigField("String", "API_BASE_URL", quoted(apiBase))
        buildConfigField("String", "WEB_ORIGIN", quoted(webOrigin))
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core:1.16.0")
    implementation("com.google.android.gms:play-services-location:21.3.0")
    testImplementation("junit:junit:4.13.2")
}
