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
  Sunset,
  Gauge,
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
  code: number;
  isDay: number;
  humidity: number;
  windSpeed: number;
  uvIndex: number;
  pressure: number;
  sunrise: string;
  sunset: string;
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
  if (code === 85 || code === 86) return 'Snow Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Clear';
}

function resolveVariant(code: number, isDay: number): WeatherVariant {
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snowy';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return 'rainy';
  return isDay === 0 ? 'night' : 'day';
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
    return <CloudSnow size={size} />;
  }
  if (code >= 95) {
    return <CloudLightning size={size} />;
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return <CloudRain size={size} />;
  }
  if (code === 2 || code === 3 || code === 45 || code === 48) {
    return <Cloud size={size} />;
  }
  return isDay === 0 ? <Moon size={size} /> : <Sun size={size} color="#F9AB00" />;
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

  const fetchWeatherForCoords = async (lat: number, lon: number, cityOverride?: string, regionOverride?: string) => {
    setLoading(true);
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,surface_pressure,wind_speed_10m` +
        `&hourly=temperature_2m,weather_code,is_day,precipitation_probability` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,precipitation_probability_max,sunrise,sunset` +
        `&timezone=auto&forecast_days=7`;

      const [wxRes, geoRes] = await Promise.all([
        fetch(url),
        cityOverride
          ? Promise.resolve(null)
          : fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`
            ).catch(() => null),
      ]);

      const wx = await wxRes.json();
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
          iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--';
        return {
          date: d,
          dayName,
          code: daily.weather_code?.[i] ?? 0,
          maxTemp: daily.temperature_2m_max?.[i] ?? 0,
          minTemp: daily.temperature_2m_min?.[i] ?? 0,
          precipProb: daily.precipitation_probability_max?.[i] ?? 0,
          sunrise: fmtClock(daily.sunrise?.[i]),
          sunset: fmtClock(daily.sunset?.[i]),
        };
      });

      const code = Number(cur.weather_code ?? 0);
      const isDay = Number(cur.is_day ?? 1);

      setWeather({
        city: resolvedCity,
        region: resolvedRegion,
        variant: resolveVariant(code, isDay),
        temp: cur.temperature_2m ?? 0,
        apparentTemp: cur.apparent_temperature ?? cur.temperature_2m ?? 0,
        highTemp: dailyList[0]?.maxTemp ?? cur.temperature_2m ?? 0,
        lowTemp: dailyList[0]?.minTemp ?? cur.temperature_2m ?? 0,
        condition: describeWmoCode(code),
        code,
        isDay,
        humidity: cur.relative_humidity_2m ?? 0,
        windSpeed: cur.wind_speed_10m ?? 0,
        uvIndex: daily.uv_index_max?.[0] ?? 0,
        pressure: cur.surface_pressure ?? 1013,
        sunrise: dailyList[0]?.sunrise || '--:--',
        sunset: dailyList[0]?.sunset || '--:--',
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
      // Last-resort fallback (Kolkata) if both GPS and IP lookup fail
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

  return (
    <div className={`sh-wx-root variant-${variant}`}>
      <div className="sh-wx-ambient-glow" />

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
            {/* Hero Temperature Card (Google Weather M3) */}
            <section className="sh-wx-hero">
              <div className="sh-wx-hero-main">
                <span className="sh-wx-hero-temp">{formatTemp(weather.temp)}</span>
                <div className="sh-wx-hero-icon">
                  <WeatherConditionIcon code={weather.code} isDay={weather.isDay} size={52} />
                </div>
              </div>
              <p className="sh-wx-hero-cond">{weather.condition}</p>
              <p className="sh-wx-hero-meta">
                High {formatTemp(weather.highTemp)} • Low {formatTemp(weather.lowTemp)} • Feels like{' '}
                {formatTemp(weather.apparentTemp)}
              </p>
            </section>

            {/* Hourly Forecast Strip */}
            <section className="sh-wx-card">
              <h3 className="sh-wx-card-title">Hourly forecast</h3>
              <div className="sh-wx-hourly-strip">
                {weather.hourly.map((h, i) => (
                  <div key={i} className="sh-wx-hour-item">
                    <span className="sh-wx-hour-temp">{formatTemp(h.temp)}</span>
                    <div className="sh-wx-hour-icon">
                      <WeatherConditionIcon code={h.code} isDay={h.isDay} size={22} />
                    </div>
                    {h.precipProb > 10 && (
                      <span className="sh-wx-hour-rain">{h.precipProb}%</span>
                    )}
                    <span className="sh-wx-hour-time">{h.time}</span>
                  </div>
                ))}
              </div>
            </section>

            {/* 7-Day Forecast Card */}
            <section className="sh-wx-card">
              <h3 className="sh-wx-card-title">7-day forecast</h3>
              <div className="sh-wx-daily-list">
                {weather.daily.map((d) => {
                  const leftPct = ((d.minTemp - weekMin) / tempSpan) * 100;
                  const widthPct = Math.max(8, ((d.maxTemp - d.minTemp) / tempSpan) * 100);
                  return (
                    <div key={d.date} className="sh-wx-day-row">
                      <span className="sh-wx-day-name">{d.dayName}</span>
                      <div className="sh-wx-day-icon">
                        <WeatherConditionIcon code={d.code} isDay={1} size={20} />
                        {d.precipProb > 15 && (
                          <span className="sh-wx-day-prob">{d.precipProb}%</span>
                        )}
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

            {/* Current Conditions Bento Grid */}
            <section className="sh-wx-bento-grid">
              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Wind size={16} />
                  <span>Wind</span>
                </div>
                <strong className="sh-wx-bento-val">{Math.round(weather.windSpeed)} km/h</strong>
              </div>

              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Droplets size={16} />
                  <span>Humidity</span>
                </div>
                <strong className="sh-wx-bento-val">{Math.round(weather.humidity)}%</strong>
              </div>

              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Sun size={16} />
                  <span>UV Index</span>
                </div>
                <strong className="sh-wx-bento-val">{weather.uvIndex.toFixed(1)}</strong>
              </div>

              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Gauge size={16} />
                  <span>Pressure</span>
                </div>
                <strong className="sh-wx-bento-val">{Math.round(weather.pressure)} hPa</strong>
              </div>

              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Sunrise size={16} />
                  <span>Sunrise</span>
                </div>
                <strong className="sh-wx-bento-val">{weather.sunrise}</strong>
              </div>

              <div className="sh-wx-bento-card">
                <div className="sh-wx-bento-head">
                  <Sunset size={16} />
                  <span>Sunset</span>
                </div>
                <strong className="sh-wx-bento-val">{weather.sunset}</strong>
              </div>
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
