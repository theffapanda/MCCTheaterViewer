// Included inside NativeStateExport.cpp's anonymous namespace, after AllocateNear.
// Diagnostic call-site observers for retail b209d845 only. Every wrapper calls
// the original function once with untouched arguments and returns its result.
std::ofstream airborneProbe;
std::mutex airborneProbeMutex;
std::atomic<uint64_t> airborneProbeSequence{0};
thread_local uint32_t airborneProbeUnit = 0xffffffff;
thread_local uint64_t airbornePredictionId = 0;

std::string ProbeHex(const void* address, size_t count) {
    Bytes bytes(count); if (!SafeCopy(bytes.data(), address, count)) return "null";
    const char* digits = "0123456789abcdef"; std::string result = "\"";
    for (const auto b : bytes) { result += digits[b >> 4]; result += digits[b & 15]; }
    return result + "\"";
}
std::string ProbeVector(const float* address) {
    float value[3]; if (!SafeCopy(value, address, sizeof(value))) return "null";
    std::ostringstream out; out.precision(9);
    out << '[' << value[0] << ',' << value[1] << ',' << value[2] << ']'; return out.str();
}
BYTE* ProbeObject(uint32_t datum) {
    BYTE *tls = EngineTls(), *objects = nullptr, *rows = nullptr, *object = nullptr;
    if (!tls || datum == 0xffffffff || !Read(tls + 0x38, objects) || !objects ||
        !Read(objects + 0x48, rows) || !rows || !Read(rows + (datum & 0xffff) * 0x18 + 0x10, object)) return nullptr;
    return object;
}
std::string ProbeUnit(uint32_t datum) {
    BYTE* object = ProbeObject(datum); if (!object) return "null";
    int16_t motor = 0; Read(object + 0x162, motor);
    BYTE *tagRows = nullptr, *tagBase = nullptr; uint16_t tag = 0; uint32_t tagOffset = 0; float reaction = 0;
    const bool definition = Read(object, tag) && Read(image + 0xa49018, tagRows) && tagRows &&
        Read(tagRows + size_t(tag) * 8 + 4, tagOffset) && tagOffset && Read(image + 0x1fcf4c8, tagBase) && tagBase && Read(tagBase + size_t(tagOffset) * 4 + 0x3b4, reaction);
    std::ostringstream out; out.precision(9);
    out << "{\"objectFlags\":" << ProbeHex(object + 0xa8, 4)
        << ",\"physics\":" << ProbeHex(object + 0x4dc, 4)
        << ",\"jumpAge\":" << ProbeHex(object + 0x4a9, 1)
        << ",\"motor\":" << (motor > 0 ? ProbeHex(object + motor, 0x24) : "null") << ",\"airborneReactionScale\":";
    if (definition) out << reaction; else out << "null"; out << '}';
    return out.str();
}
void ProbeWrite(const char* kind, uint32_t datum, const std::string& fields) {
    if (!capturing || !enabled || finalized) return;
    BYTE *tls = EngineTls(), *time = nullptr; int32_t ticks = -1;
    ReadGameTicks(tls, time, ticks);
    std::lock_guard<std::mutex> lock(airborneProbeMutex);
    airborneProbe << "{\"kind\":" << Quote(kind) << ",\"sequence\":" << ++airborneProbeSequence
        << ",\"thread\":" << GetCurrentThreadId() << ",\"gameTicks\":" << ticks
        << ",\"filmCursor\":" << FilmCursor() << ",\"datum\":" << datum << fields << "}\n";
}
using ProbePredictFn = bool(*)(uint32_t, float, uint64_t, uint64_t, uint64_t, uint64_t, float*);
bool ProbePredict(uint32_t unit, float horizon, uint64_t a3, uint64_t flags, uint64_t a5, uint64_t a6, float* result) {
    const auto previousUnit = airborneProbeUnit; const auto previousId = airbornePredictionId;
    airborneProbeUnit = unit; airbornePredictionId = ++airborneProbeSequence;
    const auto id = airbornePredictionId;
    const bool accepted = reinterpret_cast<ProbePredictFn>(image + 0x38bd38)(unit, horizon, a3, flags, a5, a6, result);
    if (capturing) { std::ostringstream out; out.precision(9); out << ",\"predictionId\":" << id << ",\"horizon\":" << horizon << ",\"flags\":" << flags << ",\"accepted\":" << (accepted ? "true" : "false") << ",\"time\":";
        if (accepted && result) out << *result; else out << "null"; ProbeWrite("prediction", unit, out.str()); }
    airborneProbeUnit = previousUnit; airbornePredictionId = previousId; return accepted;
}
using ProbePositionFn = void(*)(uint32_t, float*);
void ProbePosition(uint32_t unit, float* position) {
    reinterpret_cast<ProbePositionFn>(image + 0x3451b4)(unit, position);
    if (capturing) ProbeWrite("prediction-position", unit, ",\"predictionId\":" + std::to_string(airbornePredictionId) + ",\"position\":" + ProbeVector(position));
}
using ProbeVelocityFn = void(*)(uint32_t, float*, float*);
void ProbeVelocity(uint32_t unit, float* velocity, float* angular) {
    reinterpret_cast<ProbeVelocityFn>(image + 0x345480)(unit, velocity, angular);
    if (capturing) ProbeWrite(airbornePredictionId ? "prediction-velocity" : "phase-velocity", unit,
        ",\"predictionId\":" + std::to_string(airbornePredictionId) + ",\"velocity\":" + ProbeVector(velocity) + ",\"unit\":" + ProbeUnit(unit));
}
using ProbeTraceFn = bool(*)(uint64_t, uint8_t, const float*, const float*, uint32_t, int32_t, int32_t, void*);
bool ProbeTrace(uint64_t flags, uint8_t a2, const float* start, const float* delta, uint32_t exclude, int32_t a6, int32_t a7, void* result) {
    const std::string from = capturing ? ProbeVector(start) : "null", direction = capturing ? ProbeVector(delta) : "null";
    const bool hit = reinterpret_cast<ProbeTraceFn>(image + 0x1fd748)(flags, a2, start, delta, exclude, a6, a7, result);
    if (capturing) { std::ostringstream out; out << ",\"predictionId\":" << airbornePredictionId << ",\"flags\":" << flags << ",\"a2\":" << unsigned(a2)
        << ",\"exclude\":" << exclude << ",\"a6\":" << a6 << ",\"a7\":" << a7 << ",\"start\":" << from << ",\"displacement\":" << direction
        << ",\"hit\":" << (hit ? "true" : "false") << ",\"result\":" << ProbeHex(result, 0x64); ProbeWrite("trace", airborneProbeUnit, out.str()); }
    return hit;
}
using ProbePhysicsFn = bool(*)(uint32_t, bool, bool, bool, bool, void*);
bool ProbePhysics(uint32_t unit, bool airborne, bool jumpDelay, bool a4, bool a5, void* result) {
    const auto previous = airborneProbeUnit; airborneProbeUnit = unit;
    const std::string before = capturing ? ProbeUnit(unit) : "null";
    const bool updated = reinterpret_cast<ProbePhysicsFn>(image + 0x3bae08)(unit, airborne, jumpDelay, a4, a5, result);
    if (capturing) { std::ostringstream out; out << ",\"airborne\":" << (airborne ? "true" : "false") << ",\"jumpDelay\":" << (jumpDelay ? "true" : "false")
        << ",\"updated\":" << (updated ? "true" : "false") << ",\"before\":" << before << ",\"after\":" << ProbeUnit(unit)
        << ",\"result\":" << (updated ? ProbeHex(result, 0x10) : "null"); ProbeWrite("physics", unit, out.str()); }
    airborneProbeUnit = previous; return updated;
}
std::string ProbeContacts(const BYTE* input) {
    uint16_t index = 0; BYTE *array = nullptr, *elements = nullptr, *group = nullptr, *contacts = nullptr; int32_t count = -1;
    if (!Read(input + 0x5c, index) || !Read(image + 0x46b7710, array) || !array || !Read(array + 0x48, elements) || !elements ||
        !Read(elements + size_t(index) * 0xc0 + 0x20, group) || !group || !Read(group, contacts) || !Read(group + 8, count) || count < 0 || count > 60) return "null";
    int32_t groups = -1; Read(elements + size_t(index) * 0xc0 + 0x28, groups);
    std::ostringstream out; out << "{\"groups\":" << groups << ",\"count\":" << count << ",\"cachedBodyMotion\":" << ProbeVector(reinterpret_cast<float*>(group + 0x34)) << ",\"raw\":" << (count ? ProbeHex(contacts, size_t(count) * 0x44) : "\"\"") << '}'; return out.str();
}
using ProbeGroundFn = void(*)(BYTE*, BYTE*, BYTE*);
void ProbeGround(BYTE* state, BYTE* result, BYTE* input) {
    const std::string before = capturing ? ProbeHex(state, 0x80) : "null", inputs = capturing ? ProbeHex(input, 0x80) : "null", contacts = capturing ? ProbeContacts(input) : "null";
    BYTE* definition = nullptr; Read(input, definition);
    const std::string def = capturing && definition ? ProbeHex(definition, 0x88) : "null";
    reinterpret_cast<ProbeGroundFn>(image + 0x218ffc)(state, result, input);
    if (capturing) ProbeWrite("support", airborneProbeUnit, ",\"before\":" + before + ",\"after\":" + ProbeHex(state, 0x80) + ",\"input\":" + inputs + ",\"definition\":" + def + ",\"contacts\":" + contacts + ",\"result\":" + ProbeHex(result, 0x10));
}
using ProbeBoolFn = bool(*)(uint32_t);
using ProbeNormalFn = void(*)(BYTE*, float*);
void ProbeNormal(BYTE* contact, float* normal) {
    reinterpret_cast<ProbeNormalFn>(image + 0x15deb0)(contact, normal);
    if (capturing) ProbeWrite("support-contact-normal", airborneProbeUnit, ",\"contact\":" + ProbeHex(contact, 0x44) + ",\"normal\":" + ProbeVector(normal));
}
using ProbeIslandFn = bool(*)(BYTE*);
bool ProbeIsland(BYTE* component) {
    const bool active = reinterpret_cast<ProbeIslandFn>(image + 0x160ba8)(component);
    if (capturing) ProbeWrite("support-island", airborneProbeUnit, ",\"active\":" + std::string(active ? "true" : "false"));
    return active;
}
bool ProbeFall(uint32_t unit) {
    const bool result = reinterpret_cast<ProbeBoolFn>(image + 0x3cfa24)(unit);
    if (capturing) ProbeWrite("fall", unit, ",\"accepted\":" + std::string(result ? "true" : "false") + ",\"unit\":" + ProbeUnit(unit));
    return result;
}
bool ProbeJump(uint32_t unit) {
    const bool result = reinterpret_cast<ProbeBoolFn>(image + 0x3cf490)(unit);
    if (capturing) ProbeWrite("jump", unit, ",\"accepted\":" + std::string(result ? "true" : "false") + ",\"unit\":" + ProbeUnit(unit));
    return result;
}
bool InstallAirborneInputProbe() {
    struct Site { uint32_t call, target; const void* wrapper; };
    const Site sites[] = {{0x3d04ef,0x38bd38,reinterpret_cast<const void*>(&ProbePredict)},{0x38bdb8,0x3451b4,reinterpret_cast<const void*>(&ProbePosition)},
        {0x38bdc8,0x345480,reinterpret_cast<const void*>(&ProbeVelocity)},{0x3d044a,0x345480,reinterpret_cast<const void*>(&ProbeVelocity)},{0x38bee3,0x1fd748,reinterpret_cast<const void*>(&ProbeTrace)},
        {0x3d0b7a,0x3bae08,reinterpret_cast<const void*>(&ProbePhysics)},{0x3cfb7a,0x3bae08,reinterpret_cast<const void*>(&ProbePhysics)},{0x1dcbe4,0x218ffc,reinterpret_cast<const void*>(&ProbeGround)},
        {0x3cfc29,0x3cfa24,reinterpret_cast<const void*>(&ProbeFall)},{0x3cfc15,0x3cf490,reinterpret_cast<const void*>(&ProbeJump)},
        {0x2194b8,0x160ba8,reinterpret_cast<const void*>(&ProbeIsland)},
        {0x219242,0x15deb0,reinterpret_cast<const void*>(&ProbeNormal)}};
    for (const auto& s : sites) { int32_t relative = 0; memcpy(&relative, image + s.call + 1, 4);
        if (image[s.call] != 0xe8 || s.call + 5 + relative != s.target) { Log("airborne_probe_error", "call-site signature mismatch"); return false; } }
    BYTE* bridges = AllocateNear(image, 4096); if (!bridges) return false;
    size_t i = 0; for (const auto& s : sites) { BYTE* p = bridges + 16 * i++; p[0] = 0xff; p[1] = 0x25; memset(p + 2, 0, 4); memcpy(p + 6, &s.wrapper, 8); }
    DWORD protect = 0; if (!VirtualProtect(bridges,4096,PAGE_EXECUTE_READ,&protect) || !FlushInstructionCache(GetCurrentProcess(),bridges,4096)) return false;
    i = 0; for (const auto& s : sites) { const auto distance = bridges + 16 * i++ - (image + s.call + 5); if (distance < INT32_MIN || distance > INT32_MAX) return false;
        const int32_t relative = static_cast<int32_t>(distance); if (!VirtualProtect(image+s.call,5,PAGE_EXECUTE_READWRITE,&protect)) return false;
        memcpy(image+s.call+1,&relative,4); DWORD ignored = 0; VirtualProtect(image+s.call,5,protect,&ignored); FlushInstructionCache(GetCurrentProcess(),image+s.call,5); }
    airborneProbe.open(outputDirectory / "airborne-inputs.jsonl",std::ios::out|std::ios::trunc);
    if (!airborneProbe) return false;
    Log("airborne_probe_ready","12 verified observer call sites; original arguments and results retained"); return true;
}
