#pragma once

#include <ArduinoJson.h>
#include "settings.h"
#include "ota_manager.h"
#include "wifi_setup.h"

using WriteStatus = void (*)(JsonObject);
using SaveControls = bool (*)(JsonObjectConst, const char*&);
using ResetBoard = bool (*)();

void beginWeb(WifiSetup& wifi, const AppConfig& config, WriteStatus writeStatus, SaveControls saveControls,
              RefreshBoard refreshBoard, ResetBoard resetBoard);
void tickWeb();
bool filesystemReady();
