plugins {
    id("com.android.application")
}

android {
    namespace = "com.androidcontrol.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.androidcontrol.agent"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }
}
