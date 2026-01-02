# Intraday Signals API (15m) — Output & Logic (v1.0)

Esta API genera señales intraday (15m) para activos de bolsa (acciones/ETFs) evaluando setups de:
- `INTRADAY_BREAKOUT`
- `INTRADAY_PULLBACK`
- `INTRADAY_TREND`

El output incluye:
- Niveles clave (`entry_reference`, `invalidation_level`, `target_level`)
- Evaluación de tradeabilidad (`assessment`)
- Scoring (`score`)
- Evidencia opcional (`evidence`)

> Nota: Este sistema es un detector de setups (no una predicción garantizada).

---

## 1) Flujo general

### Evaluator
Cada estrategia tiene un evaluator que:
- valida si hay suficientes velas
- calcula si existe setup (ok/failed)
- devuelve `key_levels` + `failed_reasons` + `evidence`

### Builder (`buildIntradayAssessment`)
Consume velas + `key_levels` y calcula:
- riesgo (stop)
- reward (target)
- RR
- distancia a EMA20/EMA50
- estado final del setup: `VALID | INCOMPLETE | INVALID`
- score (0–100)

### Regla de emisión
La API emite una señal sólo si:
- `assessment.verdict.setup_state === "VALID"`

---

## 2) Estructura de la señal (`IntradaySignal`)

### Campos principales

- `intraday_signal_id`: ID único de la señal
- `strategy_id`: estrategia (BREAKOUT / PULLBACK / TREND)
- `symbol`: activo
- `detected_at`: timestamp ISO
- `timeframe`: `"15m"`
- `key_levels`: plan de trade
- `assessment`: evaluación completa del setup
- `score`: score final + componentes
- `evidence`: opcional (si `include_evidence=true`)

---

## 3) Key Levels (`key_levels`)

Los niveles definen el plan base del trade.

### `entry_reference`
Nivel de entrada sugerido o referencia de activación.
- Breakout: nivel de ruptura (rangeHigh o rangeLow)
- Pullback/Trend: `price` (último close 15m)

### `invalidation_level`
Nivel donde el setup queda invalidado (stop conceptual).
- Breakout: `rangeHigh - buffer` (long) / `rangeLow + buffer` (short)
- Pullback/Trend: último swing fractal contra la dirección

### `target_level`
Objetivo de take-profit.
- Breakout: extensión del rango desde entry_reference usando ATR y/o R
- Pullback: swing a favor de tendencia o `price ± ATR`
- Trend: `price ± max(stopAbs, ATR)`

### `support`, `resistance` (opcionales)
Niveles estructurales del rango.
- Utilizados principalmente por Breakout.

---

## 4) Assessment (`assessment`)

`assessment` es la evaluación cuantitativa del setup.

### 4.1) Entry

- `last_price`: último close 15m
- `ema20_15m`, `ema50_15m`: EMA 20 y 50
- `dist_to_ema20_pct`: (price - ema20) / price
- `dist_to_ema50_pct`: (price - ema50) / price
- `dist_to_resistance_pct`: distancia a resistencia si existe
- `dist_to_support_pct`: distancia a soporte si existe

---

### 4.2) Risk

- `invalidation_level`
- `stop_distance_abs`: |price - invalidation|
- `stop_distance_pct`: stopAbs / price

#### Thresholds de stop (intraday)
- `STOP_TOO_TIGHT` si stopPct < 0.25% (0.0025)
- `STOP_TOO_WIDE` si stopPct > 1.20% (0.012)

---

### 4.3) Reward

- `target_level`
- `target_distance_abs`: |target - price|
- `target_distance_pct`: rewardAbs / price
- `target_source`: origen del target

#### `target_source` posibles
- `EVALUATOR`: target definido por evaluator
- `RESISTANCE`: target tomado de resistencia
- `SWING`: target basado en swing fractal
- `RANGE_EXT`: extensión de rango/ruptura
- `UNKNOWN`: fallback/indeterminado

#### Threshold de room
- `LOW_ROOM_TO_TARGET` si rewardPct < 0.80% (0.008)

---

### 4.4) RR

- `rr_ratio`: rewardAbs / stopAbs
- `rr_bucket`: `GOOD` (>=2.0) | `OK` (>=1.5) | `LOW` (<1.5)

#### Threshold RR
- `RR_TOO_LOW` si rr < 1.5

---

### 4.5) Verdict

- `setup_state`: `VALID | INCOMPLETE | INVALID`
- `reason_codes`: lista de motivos
- `notes`: explicaciones humanas (con números)

---

## 5) Reason Codes

### INVALID
- `STOP_TOO_TIGHT`
- `STOP_TOO_WIDE`
- `RR_TOO_LOW`

### INCOMPLETE
- `CHASING_PRICE`: distEma20 > 1.5% (0.015)
- `LOW_ROOM_TO_TARGET`: rewardPct < 0.8% (0.008)
- `MISSING_INVALIDATION`

---

## 6) Score (`score`)

Score final de 0 a 100 para rankear setups.

### `score.total`
Combinación ponderada:
- 40% `location`
- 35% `room`
- 25% `risk`

### Componentes
- `location`: penaliza “chasing price” (lejanía de EMA20)
- `room`: recompensa mayor target_distance_pct
- `risk`: penaliza stops grandes (stopPct alto)

### Normalización
`score.normalization` expone thresholds usados:
- `min_stop_pct`: 0.0025
- `max_stop_pct`: 0.012
- `min_room_pct`: 0.008
- `max_dist_ema20_pct`: 0.015

---

## 7) Ejemplo de señal válida (simplificado)

```json
{
  "strategy_id": "INTRADAY_PULLBACK",
  "symbol": "AAPL",
  "key_levels": {
    "entry_reference": 190.20,
    "invalidation_level": 188.90,
    "target_level": 193.00,
    "units": "PRICE"
  },
  "assessment": {
    "risk": { "stop_distance_pct": 0.0068 },
    "reward": { "target_distance_pct": 0.0147, "target_source": "SWING" },
    "rr": { "rr_ratio": 2.15, "rr_bucket": "GOOD" },
    "verdict": { "setup_state": "VALID", "reason_codes": [] }
  },
  "score": { "total": 87 }
}
```
---

## 8) Regla de emisión final
Se emite señal si y solo si:
- setup_state === "VALID"
En caso contrario:
- se devuelve NO_SIGNAL con failed_reasons (si está habilitado).