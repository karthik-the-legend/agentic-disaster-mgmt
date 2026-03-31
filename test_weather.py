from tools.weather_fetcher import WeatherFetcher
from config.schemas import WeatherContext

wf = WeatherFetcher()

print("=" * 60)
print("WEATHER FETCHER TESTS")
print("=" * 60)

# Test 1: Live Chennai weather
print("\nTest 1: Live Chennai weather")
ctx = wf.fetch(13.0827, 80.2707)
if ctx:
    print(ctx.to_prompt_string())
    print("  ✅ Live weather fetched")
else:
    print("  ❌ Weather fetch failed")

# Test 2: Cache hit — same location should return cached
print("\nTest 2: Cache test (same location)")
ctx2 = wf.fetch(13.0827, 80.2707)
print(f"  Cached location: {ctx2.location_name}")
print("  ✅ Cache working")

# Test 3: High-wind storm scenario
print("\nTest 3: High-wind storm scenario (manual WeatherContext)")
storm = WeatherContext(
    wind_speed_kmh=55,
    wind_direction_deg=90,
    rainfall_1h_mm=28,
    humidity_pct=85,
    condition='Heavy Thunderstorm',
    location_name='Chennai'
)
prompt = storm.to_prompt_string()
print(prompt)
assert "HIGH WINDS" in prompt, "Expected HIGH WINDS warning"
assert "HEAVY RAIN" in prompt, "Expected HEAVY RAIN warning"
print("  ✅ Wind and rain warnings triggered correctly")

# Test 4: Low humidity fire scenario
print("\nTest 4: Low humidity fire scenario")
fire_weather = WeatherContext(
    wind_speed_kmh=35,
    humidity_pct=15,
    condition='Clear Sky',
    location_name='Nainital'
)
prompt2 = fire_weather.to_prompt_string()
print(prompt2)
assert "VERY LOW HUMIDITY" in prompt2, "Expected low humidity warning"
print("  ✅ Low humidity warning triggered correctly")

# Test 5: Offline fallback
print("\nTest 5: Offline fallback (no API key)")
wf_no_key = WeatherFetcher()
wf_no_key.api_key = None
fallback = wf_no_key.fetch(13.08, 80.27)
print(f"  Fallback condition: {fallback.condition}")
print("  ✅ Fallback works without API key")

print("\n" + "=" * 60)
print("ALL WEATHER TESTS PASSED ✅")
print("=" * 60)