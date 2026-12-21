package com.streambert.tv

import android.app.Application

class TvApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    companion object {
        lateinit var instance: TvApplication
            private set
    }
}
