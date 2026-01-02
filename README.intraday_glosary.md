# Documentación de Señales Intraday

## 1. Señal Intraday (IntradaySignal)

### Identificadores y Metadatos

**intraday_signal_id**
- Qué es: identificador único de la señal
- Uso: tracking, logs, auditoría

**strategy_id**
- Qué es: estrategia que generó la señal
- Valores típicos:
  - `INTRADAY_BREAKOUT` → ruptura de rango (momentum)
  - `INTRADAY_PULLBACK` → retroceso dentro de tendencia
  - `INTRADAY_TREND` → continuación / tendencia estable
- Uso: determina cómo interpretar el entry/stop/target y cómo se construyó el setup

**strategy_version**
- Qué es: versión del algoritmo
- Uso: permite comparar backtests o performance de versiones

**symbol, exchange**
- Qué es: activo y mercado
- Uso: ejecución real / tracking por activo

**detected_at**
- Qué es: timestamp ISO cuando se detectó la señal
- Uso: para saber "qué tan fresca" es y para backtesting

**timeframe**
- Qué es: marco temporal base de análisis
- En tu caso: `15m` (velas de 15 minutos)

**status**
- Qué es: estado de la señal (ej. `ACTIVE`)
- Uso: gestión de lifecycle si más adelante agregás expiración o invalidación

**summary**
- Qué es: texto humano describiendo el setup
- Uso: UX / frontend

## 2. Niveles Clave (key_levels)

Estos niveles definen el "plan básico" del trade.

### entry_reference

**Qué es:** nivel de entrada sugerido (o referencia de entrada)

**Cómo se calcula:**
- Breakout: nivel de ruptura (rangeHigh o rangeLow)
- Pullback / Trend: price (último close 15m)

**Interpretación:** Es el precio al que el setup se considera activado (no siempre es "comprar exacto ahí", pero es el ancla del trade)

### invalidation_level

**Qué es:** nivel donde el setup queda invalidado → stop conceptual

**Cómo se calcula:**
- Breakout: rangeHigh - buffer (long) o rangeLow + buffer (short)
- Pullback / Trend: último swing fractal contra la dirección

**Interpretación:** Si el precio cruza este nivel, el trade se considera "fallado"

### target_level

**Qué es:** nivel objetivo de toma de ganancia (take profit)

**Cómo se calcula:**
- Breakout: extensión del rango (entry_reference ± max(stopAbs, ATR14))
- Pullback: último swing a favor de la tendencia o price ± ATR
- Trend: price ± max(stopAbs, ATR14)

**Interpretación:** Es el objetivo usado para calcular reward/room y RR

### support (opcional)

**Qué es:** soporte detectado (ej. mínimo del rango)

**Se usa en:** Breakout principalmente

**Interpretación:** Nivel donde suele haber compras / rebotes

### resistance (opcional)

**Qué es:** resistencia detectada (ej. máximo del rango)

**Se usa en:** Breakout principalmente

**Interpretación:** Nivel donde suele haber ventas / techo

### units

**Qué es:** unidad del nivel (`PRICE`)

**Uso:** por si en futuro tuvieras niveles por PCT, etc.

## 3. Evaluación de Tradeabilidad (assessment)

Esta es la parte más importante para decidir si invertir.

**assessment.version**
- Versión del builder / scoring (v1.0)

**assessment.timeframe**
- Timeframe analizado (15m)

**assessment.as_of_candle_ts**
- Timestamp del último candle usado
- Interpretación: la señal vale para esa foto del mercado

### 3.1 assessment.entry

**last_price**
- Qué es: precio actual (último close 15m)
- Uso: base para distancias y percentajes

**ema20_15m, ema50_15m**
- Qué son: medias exponenciales 20 y 50 sobre cierre 15m
- Uso en lógica:
  - contexto tendencia (ema20 > ema50)
  - evitar chasing (precio muy lejos de EMA20)
- Interpretación:
  - ema20 > ema50 → sesgo alcista
  - ema20 < ema50 → sesgo bajista

**dist_to_ema20_pct**
- Qué es: distancia del precio a EMA20 en porcentaje
- Cómo se calcula: `(price - ema20) / price`
- Uso en lógica:
  - si `abs(dist_to_ema20_pct) > 0.015` → setup pasa a `INCOMPLETE` (CHASING_PRICE)
- Interpretación:
  - muy alto → precio extendido, riesgo de pullback (entrás tarde)

**dist_to_ema50_pct**
- Igual que EMA20 pero con EMA50
- Uso: informativo / debug

**dist_to_resistance_pct, dist_to_support_pct (opcionales)**
- Qué son: distancia a niveles estructurales
- Uso: contexto adicional para decidir si hay "espacio"
- Cálculo resistencia: `(resistance - price) / price`

### 3.2 assessment.risk

**invalidation_level**
- Igual que en key_levels pero ya confirmado en assessment

**stop_distance_abs**
- Qué es: distancia absoluta entre entrada y invalidación
- Cálculo: `Math.abs(price - invalidation)`
- Interpretación: cuánto arriesgás en dólares

**stop_distance_pct**
- Qué es: distancia del stop en porcentaje del precio
- Cálculo: `stopAbs / price`
- Uso en lógica:
  - si < 0.25% → `INVALID` (STOP_TOO_TIGHT)
  - si > 1.2% → `INVALID` (STOP_TOO_WIDE)
- Interpretación:
  - stop muy chico → te saca el ruido
  - stop muy grande → trade caro / mala eficiencia intraday

### 3.3 assessment.reward

**target_level**
- Objetivo final usado

**target_distance_abs**
- Qué es: distancia absoluta al target
- Cálculo: `Math.abs(targetLevel - price)`

**target_distance_pct**
- Qué es: distancia al target en porcentaje
- Cálculo: `rewardAbs / price`
- Uso en lógica:
  - si `rewardPct < 0.8%` → `INCOMPLETE` (LOW_ROOM_TO_TARGET)
- Interpretación:
  - poco room → no vale el trade (no hay recorrido)

**target_source**
- Qué es: de dónde salió el target
- Valores:
  - `EVALUATOR` → lo definió el evaluator (ej. swing high/low)
  - `RESISTANCE` → se tomó de un nivel de resistencia
  - `SWING` → viene de un swing fractal
  - `RANGE_EXT` → extensión del rango usando ATR o move
  - `UNKNOWN` → fallback por falta de info
- Uso: trazabilidad y debugging

### 3.4 assessment.rr

**rr_ratio**
- Qué es: Risk/Reward ratio (en realidad reward/risk en tu cálculo)
- Cálculo: `rr = rewardAbs / stopAbs`
- Uso en lógica:
  - si `rr < 1.5` → `INVALID` (RR_TOO_LOW)
- Interpretación práctica:
  - rr = 2.0 → por cada $1 de riesgo, el target te da $2
  - rr = 1.0 → ganás lo mismo que arriesgás
  - rr < 1.0 → trade desfavorable (arriesgas más de lo que ganás)

**rr_bucket**
- Clasificación:
  - `GOOD` ≥ 2.0
  - `OK` ≥ 1.5
  - `LOW` < 1.5

### 3.5 assessment.verdict

**setup_state**
- Qué es: estado final del setup según tus reglas
- Valores:
  - `VALID` → se puede emitir señal y operar
  - `INCOMPLETE` → setup prometedor pero faltan condiciones (no operar aún)
  - `INVALID` → descartar (no cumple reglas mínimas de riesgo/reward)
- Regla en tu API: sólo emite señal si `VALID`

**reason_codes**
- Qué es: códigos que explican por qué quedó `INCOMPLETE`/`INVALID`
- Principales:
  - `MISSING_INVALIDATION` → no hay stop confiable (no evaluar trade)
  - `STOP_TOO_TIGHT` → stopPct < 0.25%
  - `STOP_TOO_WIDE` → stopPct > 1.20%
  - `RR_TOO_LOW` → rr < 1.5
  - `CHASING_PRICE` → distEma20 > 1.5%
  - `LOW_ROOM_TO_TARGET` → rewardPct < 0.8%

**notes**
- Explicación humana con números y thresholds

## 4. Puntuación (score)

**score.total**
- Score general (0–100)
- Cómo se calcula:
  - 40% location
  - 35% room
  - 25% risk
- Uso: rankear señales

**score.components.location**
- Qué tan "bueno" es el precio vs EMA20 (no chasing)
- Penaliza cuando estás lejos de la EMA20

**score.components.room**
- Qué tanto espacio hay al target (rewardPct)

**score.components.risk**
- Qué tan eficiente es el stop (stopPct)

**score.normalization**
- thresholds que se usaron para el scoring
- Uso: debugging y transparencia

## Resumen de Reglas (Cheat Sheet)

### ✅ Una señal es operable sólo si:

- `setup_state === 'VALID'`
- `stopPct ∈ [0.25%, 1.2%]`
- `rewardPct ≥ 0.8%`
- `rr ≥ 1.5`
- `distEma20 ≤ 1.5%`