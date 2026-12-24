package com.example.lifeos

import android.app.Application
import com.example.lifeos.core.Net
import com.example.lifeos.core.Reader

/** Sets up the shared network client before any screen, service or receiver runs. */
class LifeApp : Application() {
  override fun onCreate() {
    super.onCreate()
    Net.init(this)
    Reader.init(this)
  }
}
