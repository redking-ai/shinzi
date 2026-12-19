import { useEffect, useState } from 'react';
import {
  MapPin,
  Search,
  Sun,
  Moon,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Wind,
  Droplets,
  Sunrise,
  Gauge,
  Eye,
  Waves,
  Thermometer,
  CloudDrizzle,
  X,
  RefreshCw,
} from 'lucide-react';
import './WeatherScreen.css';

type WeatherVariant = 'day' | 'night' | 'rainy' | 'snowy';

interface HourlyPoint {
  time: string;
  temp: number;
  code: number;
  isDay: number;
  precipProb: number;
}

interface DailyPoint {
  date: string;
  dayName: string;
  code: number;
  maxTemp: number;
  minTemp: number;
  precipProb: number;
  sunrise: string;
  sunset: string;
  sunriseIso?: string;
  sunsetIso?: string;
}

interface WeatherData {
  city: string;
  region?: string;
  variant: WeatherVariant;
  temp: number;
  apparentTemp: number;
  highTemp: number;
  lowTemp: number;
  condition: string;
  advisory: string;
  code: number;
  isDay: number;
  humidity: number;
  dewPoint: number;
  windSpeed: number;
  windDirDeg: number;
  windDirLabel: string;
  windGusts: number;
  uvIndex: number;
  pressure: number;
  visibilityKm: number;
  aqi: number;
  aqiLabel: string;
  precipTotal24h: number;
  sunrise: string;
  sunset: string;
  sunProgress: number; // 0..1
  moonPhaseName: string;
  moonIllumPct: number;
  hourly: HourlyPoint[];
  daily: DailyPoint[];
}

interface GeoSuggestion {
  id: number;
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

function describeWmoCode(code: number): string {
  if (code === 0) return 'Clear';
  if (code === 1) return 'Mostly Clear';
  if (code === 2) return 'Partly Cloudy';
  if (code === 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Foggy';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 85 && code <= 86) return 'Snow Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Clear';
}

function resolveVariant(code: number, isDay: number): WeatherVariant {
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snowy';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return 'rainy';
  return isDay === 0 ? 'night' : 'day';
}

function degToCompass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

function getUvLabel(uv: number): string {
  if (uv < 3) return 'Low';
  if (uv < 6) return 'Moderate';
  if (uv < 8) return 'High';
  if (uv < 11) return 'Very High';
  return 'Extreme';
}

function getAqiLabel(aqi: number): string {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Sensitive';
  if (aqi <= 200) return 'Unhealthy';
  return 'Very Poor';
}

function computeMoonPhase(date = new Date()): { name: string; illumPct: number } {
  const synodicMonth = 29.53058867;
  const knownNewMoon = new Date('2000-01-06T18:14:00Z').getTime();
  const daysSince = (date.getTime() - knownNewMoon) / 86400000;
  const phase = ((daysSince % synodicMonth) + synodicMonth) % synodicMonth;
  const ratio = phase / synodicMonth;
  const illumPct = Math.round(((1 - Math.cos(2 * Math.PI * ratio)) / 2) * 100);

  let name = 'New Moon';
  if (ratio < 0.0625 || ratio >= 0.9375) name = 'New Moon';
  else if (ratio < 0.1875) name = 'Waxing Crescent';
  else if (ratio < 0.3125) name = 'First Quarter';
  else if (ratio < 0.4375) name = 'Waxing Gibbous';
  else if (ratio < 0.5625) name = 'Full Moon';
  else if (ratio < 0.6875) name = 'Waning Gibbous';
  else if (ratio < 0.8125) name = 'Last Quarter';
  else name = 'Waning Crescent';

  return { name, illumPct };
}

function WeatherConditionIcon({
  code,
  isDay = 1,
  size = 24,
}: {
  code: number;
  isDay?: number;
  size?: number;
}) {
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return <CloudSnow size={size} color="#64B5F6" />;
  }
  if (code >= 95) {
    return <CloudLightning size={size} color="#F9AB00" />;
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return <CloudRain size={size} color="#4DA8DA" />;
  }
  if (code === 2 || code === 3 || code === 45 || code === 48) {
    return <Cloud size={size} color="#90A4AE" />;
  }
  return isDay === 0 ? (
    <Moon size={size} color="#ADC7FF" />
  ) : (
    <Sun size={size} color="#F9AB00" />
  );
}

export default function WeatherScreen() {
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(true);
  const [unit, setUnit] = useState<'C' | 'F'>('C');
  const [showSearch, setShowSearch] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);

  const formatTemp = (c: number) => {
    const val = unit === 'F' ? (c * 9) / 5 + 32 : c;
    return `${Math.round(val)}°`;
  };

  const fetchWeatherForCoords = async (
    lat: number,
    lon: number,
    cityOverride?: string,
    regionOverride?: string
  ) => {
    setLoading(true);
    try {
      const wxUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,is_day,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility` +
        `&hourly=temperature_2m,weather_code,is_day,precipitation_probability` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,precipitation_probability_max,precipitation_sum,sunrise,sunset` +
        `&timezone=auto&forecast_days=10`;

      const aqiUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi`;

      const [wxRes, aqiRes, geoRes] = await Promise.all([
        fetch(wxUrl),
        fetch(aqiUrl).catch(() => null),
        cityOverride
          ? Promise.resolve(null)
          : fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`
            ).catch(() => null),
      ]);

      const wx = await wxRes.json();
      const aqiJson = aqiRes && aqiRes.ok ? await aqiRes.json().catch(() => null) : null;
      let resolvedCity = cityOverride || 'Your Location';
      let resolvedRegion = regionOverride || '';

      if (geoRes && geoRes.ok) {
        const g = await geoRes.json();
        resolvedCity = g.locality || g.city || g.principalSubdivision || resolvedCity;
        resolvedRegion = g.principalSubdivision || g.countryName || '';
      }

      const cur = wx.current || {};
      const daily = wx.daily || {};
      const hourly = wx.hourly || {};

      const nowIso = cur.time || '';
      const hourlyTimes: string[] = hourly.time || [];
      let startIdx = hourlyTimes.findIndex((t) => t >= nowIso);
      if (startIdx < 0) startIdx = 0;

      const hourlyList: HourlyPoint[] = hourlyTimes.slice(startIdx, startIdx + 24).map((t, idx) => {
        const i = startIdx + idx;
        const dt = new Date(t);
        const label =
          idx === 0
            ? 'Now'
            : dt.toLocaleTimeString([], { hour: 'numeric', hour12: true });
        return {
          time: label,
          temp: hourly.temperature_2m?.[i] ?? 0,
          code: hourly.weather_code?.[i] ?? 0,
          isDay: hourly.is_day?.[i] ?? 1,
          precipProb: hourly.precipitation_probability?.[i] ?? 0,
        };
      });

      const dailyTimes: string[] = daily.time || [];
      const dailyList: DailyPoint[] = dailyTimes.map((d, i) => {
        const dt = new Date(`${d}T12:00:00`);
        const dayName = i === 0 ? 'Today' : dt.toLocaleDateString([], { weekday: 'short' });
        const fmtClock = (iso?: string) =>
          iso
            ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
            : '--:--';
        return {
          date: d,
          dayName,
          code: daily.weather_code?.[i] ?? 0,
          maxTemp: daily.temperature_2m_max?.[i] ?? 0,
          minTemp: daily.temperature_2m_min?.[i] ?? 0,
          precipProb: daily.precipitation_probability_max?.[i] ?? 0,
          sunrise: fmtClock(daily.sunrise?.[i]),
          sunset: fmtClock(daily.sunset?.[i]),
          sunriseIso: daily.sunrise?.[i],
          sunsetIso: daily.sunset?.[i],
        };
      });

      const code = Number(cur.weather_code ?? 0);
      const isDay = Number(cur.is_day ?? 1);
      const uv = Number(daily.uv_index_max?.[0] ?? 0);
      const aqiVal = Number(aqiJson?.current?.us_aqi ?? 32);

      // Compute sun arc progress between sunrise & sunset
      let sunProgress = isDay ? 0.5 : 0;
      if (dailyList[0]?.sunriseIso && dailyList[0]?.sunsetIso) {
        const sr = new Date(dailyList[0].sunriseIso).getTime();
        const ss = new Date(dailyList[0].sunsetIso).getTime();
        const nowMs = Date.now();
        if (ss > sr) {
          sunProgress = Math.min(1, Math.max(0, (nowMs - sr) / (ss - sr)));
        }
      }

      const variant = resolveVariant(code, isDay);
      const advisory =
        variant === 'rainy'
          ? 'Rain expected — keep an umbrella handy'
          : variant === 'snowy'
          ? 'Snowy conditions — dress warmly'
          : uv >= 6 && isDay === 1
          ? 'UV levels high today'
          : isDay === 0
          ? 'Clear night sky'
          : 'Great conditions outdoors';

      const moon = computeMoonPhase();

      setWeather({
        city: resolvedCity,
        region: resolvedRegion,
        variant,
        temp: cur.temperature_2m ?? 0,
        apparentTemp: cur.apparent_temperature ?? cur.temperature_2m ?? 0,
        highTemp: dailyList[0]?.maxTemp ?? cur.temperature_2m ?? 0,
        lowTemp: dailyList[0]?.minTemp ?? cur.temperature_2m ?? 0,
        condition: describeWmoCode(code),
        advisory,
        code,
        isDay,
        humidity: cur.relative_humidity_2m ?? 0,
        dewPoint: cur.dew_point_2m ?? 0,
        windSpeed: cur.wind_speed_10m ?? 0,
        windDirDeg: cur.wind_direction_10m ?? 0,
        windDirLabel: degToCompass(cur.wind_direction_10m ?? 0),
        windGusts: cur.wind_gusts_10m ?? cur.wind_speed_10m ?? 0,
        uvIndex: uv,
        pressure: cur.surface_pressure ?? 1013,
        visibilityKm: Math.round(((cur.visibility ?? 16000) / 1000) * 10) / 10,
        aqi: aqiVal,
        aqiLabel: getAqiLabel(aqiVal),
        precipTotal24h: Math.round((daily.precipitation_sum?.[0] ?? 0) * 10) / 10,
        sunrise: dailyList[0]?.sunrise || '--:--',
        sunset: dailyList[0]?.sunset || '--:--',
        sunProgress,
        moonPhaseName: moon.name,
        moonIllumPct: moon.illumPct,
        hourly: hourlyList,
        daily: dailyList,
      });
    } catch (err) {
      console.warn('Weather fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  const detectLocationAndLoad = () => {
    setLoading(true);
    const loadByIp = async () => {
      try {
        const res = await fetch('https://ipwho.is/');
        const ip = await res.json();
        if (ip && typeof ip.latitude === 'number' && typeof ip.longitude === 'number') {
          await fetchWeatherForCoords(ip.latitude, ip.longitude, ip.city, ip.region);
          return;
        }
      } catch {}
      await fetchWeatherForCoords(22.5726, 88.3639, 'Kolkata', 'West Bengal');
    };

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          void fetchWeatherForCoords(pos.coords.latitude, pos.coords.longitude);
        },
        () => {
          void loadByIp();
        },
        { timeout: 6000, maximumAge: 300000 }
      );
    } else {
      void loadByIp();
    }
  };

  useEffect(() => {
    detectLocationAndLoad();
  }, []);

  useEffect(() => {
    const q = cityQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`
        );
        const data = await res.json();
        setSuggestions(Array.isArray(data?.results) ? data.results : []);
      } catch {
        setSuggestions([]);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [cityQuery]);

  const variant = weather?.variant || 'night';
  const weekMin = weather ? Math.min(...weather.daily.map((d) => d.minTemp)) : 0;
  const weekMax = weather ? Math.max(...weather.daily.map((d) => d.maxTemp)) : 30;
  const tempSpan = Math.max(1, weekMax - weekMin);

  const uvPct = weather ? Math.min(100, Math.max(0, (weather.uvIndex / 11) * 100)) : 0;
  const aqiPct = weather ? Math.min(100, Math.max(0, (weather.aqi / 200) * 100)) : 0;
  const sunX = weather ? 20 + weather.sunProgress * 160 : 100;
  const sunY = weather ? 58 - Math.sin(Math.PI * weather.sunProgress) * 38 : 58;

  return (
    <div className={`sh-wx-root variant-${variant}`}>
      {/* Dynamic Atmosphere Layer (Stars / Rain / Snow / Sun Glow) */}
      <div className="sh-wx-atmosphere" />

      <div className="sh-wx-scroll">
        {/* Top Location Bar */}
        <header className="sh-wx-topbar">
          <button
            type="button"
            className="sh-wx-loc-btn"
            onClick={() => setShowSearch(true)}
          >
            <MapPin size={18} />
            <div className="sh-wx-loc-text">
              <span className="sh-wx-city">{weather?.city || 'Locating...'}</span>
              {weather?.region && <span className="sh-wx-region">{weather.region}</span>}
            </div>
          </button>

          <div className="sh-wx-top-actions">
            <button
              type="button"
              className="sh-wx-chip-btn"
              onClick={() => setUnit((u) => (u === 'C' ? 'F' : 'C'))}
            >
              °{unit}
            </button>
            <button
              type="button"
              className="sh-wx-icon-btn"
              onClick={() => setShowSearch(true)}
              aria-label="Search city"
            >
              <Search size={18} />
            </button>
            <button
              type="button"
              className="sh-wx-icon-btn"
              onClick={detectLocationAndLoad}
              aria-label="Refresh location"
            >
              <RefreshCw size={17} className={loading ? 'sh-wx-spin' : ''} />
            </button>
          </div>
        </header>

        {loading && !weather ? (
          <div className="sh-wx-loading">
            <div className="sh-wx-spinner" />
            <span>Detecting location &amp; live weather...</span>
          </div>
        ) : weather ? (
          <>
            {/* Hero Temperature Section (Google Weather M3) */}
            <section className="sh-wx-hero">
              <div className="sh-wx-hero-main">
                <span className="sh-wx-hero-temp">{formatTemp(weather.temp)}</span>
                <div className="sh-wx-hero-icon">
                  <WeatherConditionIcon code={weather.code} isDay={weather.isDay} size={58} />
                </div>
              </div>
              <p className="sh-wx-hero-cond">{weather.condition}</p>
              <p className="sh-wx-hero-meta">
                Feels like {formatTemp(weather.apparentTemp)} • High {formatTemp(weather.highTemp)} • Low{' '}
                {formatTemp(weather.lowTemp)}
              </p>
              <div className="sh-wx-advisory-pill">
                <WeatherConditionIcon code={weather.code} isDay={weather.isDay} size={15} />
                <span>{weather.advisory}</span>
              </div>
            </section>

            {/* Hourly Forecast */}
            <section className="sh-wx-card">
              <h3 className="sh-wx-card-title">Hourly forecast</h3>
              <div className="sh-wx-hourly-strip">
                {weather.hourly.map((h, i) => (
                  <div key={i} className={`sh-wx-hour-item ${i === 0 ? 'now' : ''}`}>
                    <span className="sh-wx-hour-time">{h.time}</span>
                    <div className="sh-wx-hour-icon">
                      <WeatherConditionIcon code={h.code} isDay={h.isDay} size={22} />
                    </div>
                    <span className="sh-wx-hour-rain">{h.precipProb}%</span>
                    <span className="sh-wx-hour-temp">{formatTemp(h.temp)}</span>
                  </div>
                ))}
              </div>
            </section>

            {/* 10-Day Forecast */}
            <section className="sh-wx-card">
              <h3 className="sh-wx-card-title">10-day forecast</h3>
              <div className="sh-wx-daily-list">
                {weather.daily.map((d) => {
                  const leftPct = ((d.minTemp - weekMin) / tempSpan) * 100;
                  const widthPct = Math.max(8, ((d.maxTemp - d.minTemp) / tempSpan) * 100);
                  return (
                    <div key={d.date} className="sh-wx-day-row">
                      <span className="sh-wx-day-name">{d.dayName}</span>
                      <div className="sh-wx-day-icon">
                        <WeatherConditionIcon code={d.code} isDay={1} size={20} />
                        <span className="sh-wx-day-prob">{d.precipProb}%</span>
                      </div>
                      <span className="sh-wx-day-min">{formatTemp(d.minTemp)}</span>
                      <div className="sh-wx-day-bar-track">
                        <div
                          className="sh-wx-day-bar-fill"
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="sh-wx-day-max">{formatTemp(d.maxTemp)}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Rich Bento Grid (Exact Match to M3 Weather Cards) */}
            <section className="sh-wx-bento-grid">
              {/* Wind */}
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Wind size={15} />
                  <span>Wind</span>
                </div>
                <div className="sh-wx-bento-split">
                  <div>
                    <strong className="sh-wx-bento-val">{Math.round(weather.windSpeed)} km/h</strong>
                    <div className="sh-wx-bento-accent">{weather.windDirLabel}</div>
                  </div>
                  <svg viewBox="0 0 48 48" className="sh-wx-mini-svg">
                    <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
                    <g transform={`rotate(${weather.windDirDeg} 24 24)`}>
                      <polygon points="24,8 28,24 24,20 20,24" fill="#1A73E8" />
                      <polygon points="24,40 28,24 24,28 20,24" fill="currentColor" fillOpacity="0.35" />
                    </g>
                  </svg>
                </div>
                <span className="sh-wx-bento-sub">Gusts up to {Math.round(weather.windGusts)} km/h</span>
              </div>

              {/* Humidity */}
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Droplets size={15} />
                  <span>Humidity</span>
                </div>
                <div className="sh-wx-bento-split">
                  <strong className="sh-wx-bento-val">{Math.round(weather.humidity)}%</strong>
                  <svg viewBox="0 0 40 48" className="sh-wx-mini-svg">
                    <path
                      d="M20 4 C20 4 6 20 6 30 A14 14 0 0 0 34 30 C34 20 20 4 20 4 Z"
                      fill="rgba(77,168,218,0.22)"
                      stroke="#4DA8DA"
                      strokeWidth="2"
                    />
                  </svg>
                </div>
                <span className="sh-wx-bento-sub">Dew point is {formatTemp(weather.dewPoint)}</span>
              </div>

              {/* UV Index */}
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Sun size={15} />
                  <span>UV index</span>
                </div>
                <strong className="sh-wx-bento-val">
                  {Math.round(weather.uvIndex)} • {getUvLabel(weather.uvIndex)}
                </strong>
                <div className="sh-wx-scale-bar uv">
                  <div className="sh-wx-scale-dot" style={{ left: `${uvPct}%` }} />
                </div>
                <span className="sh-wx-bento-sub">
                  {weather.uvIndex >= 6 ? 'Use sun protection' : 'Low UV exposure'}
                </span>
              </div>

              {/* Pressure */}
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Gauge size={15} />
                  <span>Pressure</span>
                </div>
                <div className="sh-wx-bento-split">
                  <div>
                    <strong className="sh-wx-bento-val">{Math.round(weather.pressure)}</strong>
                    <div className="sh-wx-bento-sub">hPa</div>
                  </div>
                  <svg viewBox="0 0 56 36" className="sh-wx-mini-svg">
                    <path d="M8 30 A20 20 0 0 1 48 30" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="4" strokeLinecap="round" />
                    <path d="M8 30 A20 20 0 0 1 36 12" fill="none" stroke="#1A73E8" strokeWidth="4" strokeLinecap="round" />
                    <circle cx="36" cy="12" r="3.5" fill="#1A73E8" />
                  </svg>
                </div>
                <span className="sh-wx-bento-sub">Steady</span>
              </div>

              {/* Visibility */}
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Eye size={15} />
                  <span>Visibility</span>
                </div>
                <strong className="sh-wx-bento-val">{weather.visibilityKm} km</strong>
                <span className="sh-wx-bento-sub">
                  {weather.visibilityKm >= 10 ? 'Perfectly clear view' : 'Light atmospheric haze'}
                </span>
              </div>

              {/* Air Quality */}
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Waves size={15} />
                  <span>Air quality</span>
                </div>
                <strong className="sh-wx-bento-val">
                  {Math.round(weather.aqi)} • {weather.aqiLabel}
                </strong>
                <div className="sh-wx-scale-bar aqi">
                  <div className="sh-wx-scale-dot" style={{ left: `${aqiPct}%` }} />
                </div>
                <span className="sh-wx-bento-sub">
                  {weather.aqi <= 50 ? 'Clean air, ideal outdoors' : 'Moderate air quality'}
                </span>
              </div>
            </section>

            {/* Full-Width Sunrise & Sunset Arc Card */}
            <section className="sh-wx-card">
              <div className="sh-wx-bento-head" style={{ marginBottom: 8 }}>
                <Sunrise size={15} />
                <span>Sunrise &amp; sunset</span>
              </div>
              <svg viewBox="0 0 200 72" className="sh-wx-sun-arc-svg">
                <line x1="10" y1="58" x2="190" y2="58" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
                <path
                  d="M 20 58 Q 100 -18 180 58"
                  fill="none"
                  stroke="#F9AB00"
                  strokeOpacity="0.45"
                  strokeWidth="2.5"
                />
                <circle cx={sunX} cy={sunY} r="5.5" fill="#F9AB00" />
              </svg>
              <div className="sh-wx-sun-times">
                <div>
                  <small>Sunrise</small>
                  <strong>{weather.sunrise}</strong>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <small>Sunset</small>
                  <strong>{weather.sunset}</strong>
                </div>
              </div>
            </section>

            {/* Moon Phase & Feels Like */}
            <section className="sh-wx-bento-grid">
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Moon size={15} />
                  <span>Moon phase</span>
                </div>
                <strong className="sh-wx-bento-val" style={{ fontSize: 16 }}>
                  {weather.moonPhaseName}
                </strong>
                <span className="sh-wx-bento-sub">{weather.moonIllumPct}% illuminated</span>
              </div>

              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Thermometer size={15} />
                  <span>Feels like</span>
                </div>
                <strong className="sh-wx-bento-val">{formatTemp(weather.apparentTemp)}</strong>
                <span className="sh-wx-bento-sub">
                  {Math.abs(weather.apparentTemp - weather.temp) <= 2
                    ? 'Similar to actual temp'
                    : weather.apparentTemp > weather.temp
                    ? 'Feels warmer due to humidity'
                    : 'Feels cooler due to wind'}
                </span>
              </div>
            </section>

            {/* Rainfall Total Card */}
            <section className="sh-wx-card sh-wx-rain-total-card">
              <div>
                <div className="sh-wx-bento-head">
                  <CloudDrizzle size={15} />
                  <span>Rainfall total</span>
                </div>
                <span className="sh-wx-bento-sub">Expected in the next 24 hours</span>
              </div>
              <strong className="sh-wx-bento-val">{weather.precipTotal24h} mm</strong>
            </section>
          </>
        ) : null}
      </div>

      {/* City Search Modal */}
      {showSearch && (
        <div className="sh-wx-search-backdrop" onClick={() => setShowSearch(false)}>
          <div className="sh-wx-search-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sh-wx-search-bar">
              <Search size={18} />
              <input
                type="text"
                placeholder="Search city (e.g. Baranagar, Kolkata)..."
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                autoFocus
              />
              <button type="button" onClick={() => setShowSearch(false)}>
                <X size={18} />
              </button>
            </div>

            <button
              type="button"
              className="sh-wx-use-gps-btn"
              onClick={() => {
                setShowSearch(false);
                detectLocationAndLoad();
              }}
            >
              <MapPin size={16} />
              <span>Use my current location</span>
            </button>

            <div className="sh-wx-suggestions">
              {suggestions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="sh-wx-suggestion-row"
                  onClick={() => {
                    setShowSearch(false);
                    setCityQuery('');
                    void fetchWeatherForCoords(s.latitude, s.longitude, s.name, s.admin1 || s.country);
                  }}
                >
                  <MapPin size={15} />
                  <span>
                    {s.name}
                    {s.admin1 ? `, ${s.admin1}` : ''}
                    {s.country ? ` (${s.country})` : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
