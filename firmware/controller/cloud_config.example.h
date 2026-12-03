#pragma once
// Firebase projects the controller can sign in to. `provision <id> <hotspot> dev|prod <password>`
// picks one (tools/register-device.mjs prints that line). These values ship inside every app too,
// so they are not secret, but this file stays out of git: copy cloud_config.example.h and fill it
// from firebase/<dev|prod>/google-services.json (client[0].api_key[0].current_key and
// project_info.firebase_url without "https://").
struct CloudProject { const char* name; const char* apiKey; const char* dbHost; };
static const CloudProject CLOUD_PROJECTS[] = {
  { "dev",  "AIza...dev-api-key...",  "<dev-project>-default-rtdb.asia-southeast1.firebasedatabase.app" },
  { "prod", "AIza...prod-api-key...", "<prod-project>-default-rtdb.asia-southeast1.firebasedatabase.app" },
};
