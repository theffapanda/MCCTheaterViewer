// Reference values for desktop/web/replay-audio.js from MCC's own XAudio2 build.
// native-audio-reference.exe <xaudio2_9redist.dll> <out.json> [reverb-cases.json]
//
// X3DAudio: the emitter/listener exactly as halo3.dll b209d845 builds them for
// X3DAudioCalculate at 0x1800F9B26 (function 0x1800F9888):
//  - X3DAudioInitialize(0x3F, 111.54855, ...) at 0x1800FA0B4 (mask 0x1800F9E4E,
//    speed of sound = sound config 0x180795A28 +0x18).
//  - Listener (0x1800ABC2E, constants 0x180768F84/9C/C0): position and velocity
//    zero, front (1,0,0), top (0,0,1), pCone not set (null).
//  - Emitter: listener-relative position with y negated (0x1800F9AC9), velocity
//    as given, pCone null, front (1,0,0), top (0,0,1), InnerRadius 0,
//    InnerRadiusAngle 0, ChannelRadius 0, zero azimuths, volume and reverb curve
//    0x1808A33E0 = {(0,1),(1,1)}, LFE/LPF curves null (defaults),
//    CurveDistanceScaler FLT_MAX, DopplerScaler 0, flags 0x1003D, 6 dst channels.
// XAudio2 default matrices: a voice whose output matrix the engine never sets
// (0x1801D7690 only sets 6->8) uses XAudio2's default; read back with
// GetOutputMatrix from a 2-channel mastering voice (no audio is rendered).
// Reverb: CreateAudioReverb (delay-load ordinal #2, called at 0x1801D8AFA) driven
// directly through IXAPO, mono in / mono out as the engine's effect descriptor
// (0x1801D8B6E: InitialState 1, OutputChannels 1) on a 1-channel submix.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <xaudio2.h>
#include <x3daudio.h>
#include <xapo.h>
#include <xaudio2fx.h>
#include <algorithm>
#include <cfloat>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

typedef HRESULT(__stdcall* X3DInitFn)(UINT32, FLOAT32, X3DAUDIO_HANDLE);
typedef void(__stdcall* X3DCalcFn)(const X3DAUDIO_HANDLE, const X3DAUDIO_LISTENER*, const X3DAUDIO_EMITTER*, UINT32, X3DAUDIO_DSP_SETTINGS*);
typedef HRESULT(__stdcall* XA2CreateFn)(IXAudio2**, UINT32, XAUDIO2_PROCESSOR);
typedef HRESULT(__stdcall* CreateReverbFn)(IUnknown**);

static std::string num(double v) {
  if (std::isnan(v)) return "\"NaN\"";
  if (std::isinf(v)) return v > 0 ? "\"Infinity\"" : "\"-Infinity\"";
  char b[64]; std::snprintf(b, sizeof b, "%.9g", v); return b;
}
static std::string arr(const float* p, size_t n) {
  std::string s = "["; for (size_t i = 0; i < n; i++) { if (i) s += ","; s += num(p[i]); } return s + "]";
}

struct Case { float pos[3]; float vel[3]; UINT32 channels; };

static X3DAUDIO_DISTANCE_CURVE_POINT kCurvePoints[2] = {{0.0f, 1.0f}, {1.0f, 1.0f}};
static X3DAUDIO_DISTANCE_CURVE kCurve = {kCurvePoints, 2};

static std::string x3dCase(X3DCalcFn calc, const X3DAUDIO_HANDLE inst, const Case& c) {
  X3DAUDIO_LISTENER listener{};
  listener.OrientFront = {1, 0, 0}; listener.OrientTop = {0, 0, 1};
  listener.Position = {0, 0, 0}; listener.Velocity = {0, 0, 0}; listener.pCone = nullptr;
  float azimuths[8] = {};
  X3DAUDIO_EMITTER e{};
  e.pCone = nullptr; e.OrientFront = {1, 0, 0}; e.OrientTop = {0, 0, 1};
  e.Position = {c.pos[0], -c.pos[1], c.pos[2]};
  e.Velocity = {c.vel[0], c.vel[1], c.vel[2]};
  e.InnerRadius = 0; e.InnerRadiusAngle = 0; e.ChannelCount = c.channels; e.ChannelRadius = 0;
  e.pChannelAzimuths = azimuths; e.pVolumeCurve = &kCurve; e.pLFECurve = nullptr;
  e.pLPFDirectCurve = nullptr; e.pLPFReverbCurve = nullptr; e.pReverbCurve = &kCurve;
  e.CurveDistanceScaler = FLT_MAX; e.DopplerScaler = 0.0f;
  float matrix[6 * 8];
  for (float& m : matrix) m = -12345.0f;
  X3DAUDIO_DSP_SETTINGS d{};
  d.pMatrixCoefficients = matrix; d.pDelayTimes = nullptr; d.SrcChannelCount = c.channels; d.DstChannelCount = 6;
  calc(inst, &listener, &e, 0x1003D, &d);
  std::string s = "{\"position\":" + arr(c.pos, 3) + ",\"velocity\":" + arr(c.vel, 3) + ",\"channels\":" + std::to_string(c.channels);
  s += ",\"matrix\":" + arr(matrix, 6 * c.channels);
  s += ",\"lpfDirect\":" + num(d.LPFDirectCoefficient) + ",\"lpfReverb\":" + num(d.LPFReverbCoefficient) + ",\"reverbLevel\":" + num(d.ReverbLevel);
  s += ",\"doppler\":" + num(d.DopplerFactor) + ",\"distance\":" + num(d.EmitterToListenerDistance);
  s += ",\"emitterVelocityComponent\":" + num(d.EmitterVelocityComponent) + ",\"listenerVelocityComponent\":" + num(d.ListenerVelocityComponent) + "}";
  return s;
}

static std::vector<Case> x3dCases() {
  std::vector<Case> out;
  const float pi = 3.14159265358979f;
  const float distances[] = {0.25f, 3.0f, 40.0f};
  const int elevations[] = {-90, -75, -45, -20, 0, 20, 45, 75, 90};
  for (float dist : distances)
    for (int el : elevations)
      for (int az = 0; az < 360; az += 5) {
        if ((el == 90 || el == -90) && az) continue;
        // Halo listener space: x forward, y left, z up; azimuth counter-clockwise from forward.
        float a = az * pi / 180, b = el * pi / 180;
        Case c{{dist * cosf(b) * cosf(a), dist * cosf(b) * sinf(a), dist * sinf(b)}, {0, 0, 0}, 1};
        out.push_back(c);
      }
  // Exact axes, the origin, stereo sources, and moving emitters (Doppler term).
  const float axes[][3] = {{0, 0, 0}, {1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}, {1e-7f, 0, 0}, {0, 1e-7f, 0}, {5, 5, 0}, {-5, 5, 0}, {-5, -5, 0}, {5, -5, 0}};
  for (auto& p : axes) out.push_back(Case{{p[0], p[1], p[2]}, {0, 0, 0}, 1});
  for (int az = 0; az < 360; az += 30) {
    float a = az * 3.14159265358979f / 180;
    for (UINT32 ch : {2u, 6u}) out.push_back(Case{{4 * cosf(a), 4 * sinf(a), 1}, {0, 0, 0}, ch});
  }
  const float moving[][6] = {{10, 0, 0, -50, 0, 0}, {10, 0, 0, 50, 0, 0}, {-10, 3, 0, 20, -4, 1}, {0, 10, 0, 0, -100, 0}, {3, 4, 5, 200, 0, 0}};
  for (auto& m : moving) out.push_back(Case{{m[0], m[1], m[2]}, {m[3], m[4], m[5]}, 1});
  return out;
}

static std::string defaultMatrix(IXAudio2* xa, IXAudio2Voice* dst, UINT32 dstChannels, UINT32 srcChannels) {
  IXAudio2SubmixVoice* src = nullptr;
  XAUDIO2_SEND_DESCRIPTOR send{0, dst};
  XAUDIO2_VOICE_SENDS sends{1, &send};
  HRESULT hr = xa->CreateSubmixVoice(&src, srcChannels, 48000, 0, 0, &sends, nullptr);
  if (FAILED(hr)) return "{\"error\":\"CreateSubmixVoice " + std::to_string(hr) + "\"}";
  float m[64] = {};
  src->GetOutputMatrix(dst, srcChannels, dstChannels, m);
  src->DestroyVoice();
  return "{\"source\":" + std::to_string(srcChannels) + ",\"destination\":" + std::to_string(dstChannels) + ",\"matrix\":" + arr(m, srcChannels * dstChannels) + "}";
}

// Reverb: native XAUDIO2FX_REVERB_PARAMETERS in, impulse response and an LTI check out.
static bool readFile(const char* path, std::string& out) {
  FILE* f = nullptr; if (fopen_s(&f, path, "rb") || !f) return false;
  char buf[65536]; size_t n; while ((n = fread(buf, 1, sizeof buf, f)) > 0) out.append(buf, n); fclose(f); return true;
}
static double field(const std::string& obj, const char* name) {
  std::string key = std::string("\"") + name + "\":"; size_t p = obj.find(key);
  if (p == std::string::npos) { std::fprintf(stderr, "missing %s\n", name); std::exit(3); }
  return std::atof(obj.c_str() + p + key.size());
}

struct ReverbRun { std::vector<float> ir; double ltiMaxError = 0, ltiPeak = 0; std::string error, properties; };

static ReverbRun runReverb(CreateReverbFn create, const XAUDIO2FX_REVERB_PARAMETERS& params, size_t irFrames) {
  ReverbRun run;
  // A fresh instance per render: IXAPO::Reset drops the parameters already applied.
  auto render = [&](const std::vector<float>& x) {
    std::vector<float> y(x.size(), 0.0f);
    IUnknown* unk = nullptr;
    if (FAILED(create(&unk))) { run.error = "CreateAudioReverb"; return y; }
    IXAPO* xapo = nullptr; IXAPOParameters* xp = nullptr;
    unk->QueryInterface(__uuidof(IXAPO), (void**)&xapo); unk->QueryInterface(__uuidof(IXAPOParameters), (void**)&xp); unk->Release();
    if (!xapo || !xp) { run.error = "QueryInterface"; return y; }
    XAPO_REGISTRATION_PROPERTIES* props = nullptr;
    bool inPlace = false;
    if (SUCCEEDED(xapo->GetRegistrationProperties(&props)) && props) {
      inPlace = (props->Flags & XAPO_FLAG_INPLACE_REQUIRED) != 0;
      char b[160]; std::snprintf(b, sizeof b, "flags 0x%08X in %u-%u out %u-%u", (unsigned)props->Flags, props->MinInputBufferCount, props->MaxInputBufferCount, props->MinOutputBufferCount, props->MaxOutputBufferCount);
      run.properties = b; CoTaskMemFree(props);
    }
    const UINT32 block = 480;
    WAVEFORMATEX fmt{}; fmt.wFormatTag = WAVE_FORMAT_IEEE_FLOAT; fmt.nChannels = 1; fmt.nSamplesPerSec = 48000;
    fmt.wBitsPerSample = 32; fmt.nBlockAlign = 4; fmt.nAvgBytesPerSec = 48000 * 4;
    XAPO_LOCKFORPROCESS_PARAMETERS in{&fmt, block}, out{&fmt, block};
    HRESULT hr = xapo->LockForProcess(1, &in, 1, &out);
    if (FAILED(hr)) { char b[64]; std::snprintf(b, sizeof b, "LockForProcess 0x%08lX", (unsigned long)hr); run.error = b; return y; }
    xp->SetParameters(&params, sizeof params);
    std::vector<float> ib(block), ob(block);
    // 1 s of silence first, so the parameters are applied (and any smoothing has settled)
    // before the measured input; the effect state is still at rest.
    for (int warm = 0; warm < 100; warm++) {
      std::fill(ib.begin(), ib.end(), 0.0f);
      float* out = inPlace ? ib.data() : ob.data();
      XAPO_PROCESS_BUFFER_PARAMETERS pi{ib.data(), XAPO_BUFFER_VALID, block}, po{out, XAPO_BUFFER_VALID, block};
      xapo->Process(1, &pi, 1, &po, TRUE);
    }
    for (size_t at = 0; at < x.size(); at += block) {
      size_t n = std::min<size_t>(block, x.size() - at);
      std::fill(ib.begin(), ib.end(), 0.0f); std::copy(x.begin() + at, x.begin() + at + n, ib.begin());
      // An in-place XAPO (XAPO_FLAG_INPLACE_REQUIRED) writes its output over the input buffer.
      float* out = inPlace ? ib.data() : ob.data();
      XAPO_PROCESS_BUFFER_PARAMETERS pi{ib.data(), XAPO_BUFFER_VALID, block}, po{out, XAPO_BUFFER_VALID, block};
      xapo->Process(1, &pi, 1, &po, TRUE);
      if (po.BufferFlags == XAPO_BUFFER_SILENT) std::fill(out, out + block, 0.0f);
      std::copy(out, out + n, y.begin() + at);
    }
    xapo->UnlockForProcess(); xapo->Release(); xp->Release();
    return y;
  };
  std::vector<float> impulse(irFrames, 0.0f); impulse[0] = 1.0f;
  run.ir = render(impulse);
  if (!run.error.empty()) return run;
  // LTI check: a fresh instance fed deterministic noise; compare with the impulse response
  // convolution over the first 0.5 s (reflections can start 0.3 s late).
  const size_t n = std::min<size_t>(24000, irFrames); std::vector<float> noise(irFrames, 0.0f); uint32_t s = 1;
  for (size_t i = 0; i < n; i++) { s = s * 1664525u + 1013904223u; noise[i] = (float)((double)s / 4294967296.0 * 2 - 1); }
  std::vector<float> y = render(noise);
  for (size_t t = 0; t < n; t++) {
    double acc = 0; for (size_t k = 0; k <= t; k++) acc += (double)noise[k] * run.ir[t - k];
    run.ltiMaxError = std::max(run.ltiMaxError, std::fabs(acc - y[t])); run.ltiPeak = std::max(run.ltiPeak, std::fabs((double)y[t]));
  }
  return run;
}

// Reverb case input: one flat object per environment with the XAUDIO2FX_REVERB_I3DL2_PARAMETERS
// the engine builds at 0x1801D8E6B, plus name, frames and fullIr (0/1).
static XAUDIO2FX_REVERB_I3DL2_PARAMETERS i3dl2FromJson(const std::string& o) {
  XAUDIO2FX_REVERB_I3DL2_PARAMETERS p{};
  p.WetDryMix = (float)field(o, "WetDryMix"); p.Room = (INT32)field(o, "Room"); p.RoomHF = (INT32)field(o, "RoomHF");
  p.RoomRolloffFactor = (float)field(o, "RoomRolloffFactor"); p.DecayTime = (float)field(o, "DecayTime"); p.DecayHFRatio = (float)field(o, "DecayHFRatio");
  p.Reflections = (INT32)field(o, "Reflections"); p.ReflectionsDelay = (float)field(o, "ReflectionsDelay"); p.Reverb = (INT32)field(o, "Reverb");
  p.ReverbDelay = (float)field(o, "ReverbDelay"); p.Diffusion = (float)field(o, "Diffusion"); p.Density = (float)field(o, "Density"); p.HFReference = (float)field(o, "HFReference");
  return p;
}
static std::string nativeJson(const XAUDIO2FX_REVERB_PARAMETERS& p) {
  std::string s = "{\"WetDryMix\":" + num(p.WetDryMix) + ",\"ReflectionsDelay\":" + std::to_string(p.ReflectionsDelay) + ",\"ReverbDelay\":" + std::to_string(p.ReverbDelay);
  s += ",\"RearDelay\":" + std::to_string(p.RearDelay) + ",\"SideDelay\":" + std::to_string(p.SideDelay) + ",\"PositionLeft\":" + std::to_string(p.PositionLeft) + ",\"PositionRight\":" + std::to_string(p.PositionRight);
  s += ",\"PositionMatrixLeft\":" + std::to_string(p.PositionMatrixLeft) + ",\"PositionMatrixRight\":" + std::to_string(p.PositionMatrixRight);
  s += ",\"EarlyDiffusion\":" + std::to_string(p.EarlyDiffusion) + ",\"LateDiffusion\":" + std::to_string(p.LateDiffusion) + ",\"LowEQGain\":" + std::to_string(p.LowEQGain) + ",\"LowEQCutoff\":" + std::to_string(p.LowEQCutoff);
  s += ",\"HighEQGain\":" + std::to_string(p.HighEQGain) + ",\"HighEQCutoff\":" + std::to_string(p.HighEQCutoff) + ",\"RoomFilterFreq\":" + num(p.RoomFilterFreq) + ",\"RoomFilterMain\":" + num(p.RoomFilterMain);
  s += ",\"RoomFilterHF\":" + num(p.RoomFilterHF) + ",\"ReflectionsGain\":" + num(p.ReflectionsGain) + ",\"ReverbGain\":" + num(p.ReverbGain) + ",\"DecayTime\":" + num(p.DecayTime);
  s += ",\"Density\":" + num(p.Density) + ",\"RoomSize\":" + num(p.RoomSize) + ",\"DisableLateField\":" + std::to_string(p.DisableLateField) + "}";
  return s;
}

int main(int argc, char** argv) {
  if (argc < 3) { std::fprintf(stderr, "usage: native-audio-reference <xaudio2_9redist.dll> <out.json> [reverb-cases.json]\n"); return 2; }
  HMODULE dll = LoadLibraryA(argv[1]);
  if (!dll) { std::fprintf(stderr, "LoadLibrary failed\n"); return 1; }
  auto init = (X3DInitFn)GetProcAddress(dll, "X3DAudioInitialize");
  auto calc = (X3DCalcFn)GetProcAddress(dll, "X3DAudioCalculate");
  auto create = (XA2CreateFn)GetProcAddress(dll, "XAudio2Create");
  auto reverb = (CreateReverbFn)GetProcAddress(dll, "CreateAudioReverb");
  if (!init || !calc || !create || !reverb) { std::fprintf(stderr, "missing export\n"); return 1; }
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  std::string json = "{\"schema\":\"mcc-native-audio-reference/v1\",\"source\":\"native-audio-reference.cpp\"";

  X3DAUDIO_HANDLE inst{};
  const float speedOfSound = 111.548553f;
  if (FAILED(init(0x3F, speedOfSound, inst))) { std::fprintf(stderr, "X3DAudioInitialize failed\n"); return 1; }
  json += ",\"x3d\":{\"speakerMask\":63,\"speedOfSound\":" + num(speedOfSound) + ",\"flags\":65597,\"cases\":[";
  auto cases = x3dCases();
  for (size_t i = 0; i < cases.size(); i++) { if (i) json += ","; json += "\n" + x3dCase(calc, inst, cases[i]); }
  json += "]}";

  IXAudio2* xa = nullptr;
  json += ",\"defaultMatrices\":";
  if (SUCCEEDED(create(&xa, 0, XAUDIO2_DEFAULT_PROCESSOR))) {
    IXAudio2MasteringVoice* master = nullptr;
    HRESULT hr = xa->CreateMasteringVoice(&master, 2, 48000, 0, nullptr, nullptr, AudioCategory_GameEffects);
    if (SUCCEEDED(hr)) {
      IXAudio2SubmixVoice* six = nullptr;
      xa->CreateSubmixVoice(&six, 6, 48000, 0, 4, nullptr, nullptr);
      json += "[" + defaultMatrix(xa, master, 2, 6) + "," + defaultMatrix(xa, master, 2, 1) + "," + defaultMatrix(xa, master, 2, 2);
      if (six) { json += "," + defaultMatrix(xa, six, 6, 1) + "," + defaultMatrix(xa, six, 6, 2); six->DestroyVoice(); }
      json += "]";
      master->DestroyVoice();
    } else json += "{\"error\":\"CreateMasteringVoice " + std::to_string(hr) + "\"}";
    xa->Release();
  } else json += "{\"error\":\"XAudio2Create\"}";

  json += ",\"reverb\":[";
  if (argc > 3) {
    std::string text;
    if (!readFile(argv[3], text)) { std::fprintf(stderr, "cannot read %s\n", argv[3]); return 1; }
    size_t at = 0; bool first = true;
    for (;;) {
      size_t a = text.find('{', at + (first ? 0 : 1)); if (a == std::string::npos) break;
      size_t b = text.find('}', a); if (b == std::string::npos) break;
      std::string o = text.substr(a, b - a + 1); at = b;
      std::string name; size_t np = o.find("\"name\":");
      if (np != std::string::npos) { size_t a2 = o.find('"', np + 7), q = o.find('"', a2 + 1); while (q != std::string::npos && o[q - 1] == '\\' && o[q - 2] != '\\') q = o.find('"', q + 1); name = o.substr(a2 + 1, q - a2 - 1); }
      // The SDK's inline conversion is the code halo3.dll inlines at 0x1801D8550 (sevenDotOne TRUE).
      XAUDIO2FX_REVERB_I3DL2_PARAMETERS i3 = i3dl2FromJson(o);
      XAUDIO2FX_REVERB_PARAMETERS p{}, p2{};
      ReverbConvertI3DL2ToNative(&i3, &p, TRUE); ReverbConvertI3DL2ToNative(&i3, &p2, FALSE);
      size_t frames = (size_t)field(o, "frames"); bool full = field(o, "fullIr") != 0;
      ReverbRun r = runReverb(reverb, p, frames);
      if (!first) json += ","; first = false;
      json += "\n{\"name\":\"" + name + "\",\"frames\":" + std::to_string(frames) + ",\"native\":" + nativeJson(p) + ",\"nativeNot71\":" + nativeJson(p2);
      if (!r.error.empty()) json += ",\"error\":\"" + r.error + "\"}";
      else {
        // Energy per 100 ms block and the first 2048 samples; the whole response only on request.
        std::vector<float> energy;
        for (size_t at2 = 0; at2 < r.ir.size(); at2 += 4800) { double e = 0; for (size_t k = at2; k < std::min(r.ir.size(), at2 + 4800); k++) e += (double)r.ir[k] * r.ir[k]; energy.push_back((float)e); }
        json += ",\"xapo\":\"" + r.properties + "\",\"ltiMaxError\":" + num(r.ltiMaxError) + ",\"ltiPeak\":" + num(r.ltiPeak) + ",\"energyPer100ms\":" + arr(energy.data(), energy.size());
        json += ",\"irHead\":" + arr(r.ir.data(), std::min<size_t>(2048, r.ir.size()));
        if (full) json += ",\"ir\":" + arr(r.ir.data(), r.ir.size());
        json += "}";
      }
    }
  }
  json += "]}\n";
  FILE* f = nullptr;
  if (fopen_s(&f, argv[2], "wb") || !f) { std::fprintf(stderr, "cannot write %s\n", argv[2]); return 1; }
  fwrite(json.data(), 1, json.size(), f); fclose(f);
  return 0;
}
