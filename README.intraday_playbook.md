# Playbook de Ejecución — Intraday (15m) (v1.0)

Este documento define cómo ejecutar señales intraday generadas por la API.
El objetivo es que cualquier persona (o tu futuro yo) pueda leer una señal y decidir:

- **EXECUTE** (entrar)
- **WAIT** (esperar)
- **SKIP** (descartar)

> **Importante:** esto es un playbook de ejecución. No es asesoramiento financiero.

---

## 0) Reglas globales (aplican a TODAS las estrategias)

### 0.1) Sólo ejecutar señales `VALID`

**Regla dura**
- Si `assessment.verdict.setup_state !== "VALID"` → **NO entrar**
- A menos que estés haciendo un modo experimental

---

### 0.2) Siempre operar con stop (invalidation_level)

Si `invalidation_level == null` → no ejecutar.
El stop es la razón por la que el trade es cuantificable.

---

### 0.3) Confirmar que la señal no esté "vieja"

Una señal intraday envejece rápido.

**Recomendación:**
- `detected_at` debe ser reciente (ej. últimos 15–30 minutos).
- si no, recalcular o pedir una nueva señal.

---

### 0.4) Tamaño de posición (sizing) basado en riesgo

Si usás `capital_usd` y `risk_budget_pct`, la API ya te devuelve un sizing_hint.

**Fórmula base:**
```
maxLoss = capital_usd * risk_budget_pct / 100
qty = floor(maxLoss / stop_distance_abs)
```

---

### 0.5) Checklist previa (común)

Antes de ejecutar, verificar:

- ✅ RR >= 1.5 (ideal >= 2.0)
- ✅ stopPct entre 0.25% y 1.2%
- ✅ rewardPct >= 0.8%
- ✅ no estás entrando muy lejos de EMA20
- ✅ el precio está alineado con el contexto (tendencia si aplica)

---

## 1) Estrategia: INTRADAY_BREAKOUT (ruptura confirmada)

### 1.1) Qué significa

Detecta un precio que rompe un rango intradía (últimas ~7 horas aprox).
Busca entrar en momentum inmediatamente después de la ruptura.

### 1.2) Campos clave

- **entry_reference:** nivel de ruptura (rangeHigh o rangeLow)
- **invalidation_level:** vuelve dentro del rango con buffer
- **target_level:** extensión (ATR o 1R mínimo)
- **support, resistance:** rango detectado

### 1.3) Condiciones para EXECUTE

Ejecutar si:

- setup_state = VALID
- RR bucket = GOOD u OK
- el price está todavía cerca de entry_reference
- la ruptura es "real" (confirmación adicional)

**Confirmación recomendada:**
- Esperar cierre de la vela de 15m por encima del rango
- o esperar un pequeño pullback al nivel roto y mantenerlo

### 1.4) Entrada práctica

✅ **Entrada típica:**
- BUY cerca del entry_reference (ruptura) o en retest si existe.
- Si entrás tarde (muy arriba), el sistema te marca CHASING_PRICE.

### 1.5) Stop

Stop en invalidation_level.

### 1.6) Take Profit / gestión

TP principal en target_level.

**Alternativa:**
- 50% en target
- el resto con trailing por EMA20 o por swing low/high

### 1.7) Cuándo NO entrar aunque sea VALID

Evitar si:

- breakout en zona de resistencia daily (no calculado en tu sistema aún)
- volume bajo (si luego agregás filtro)
- el precio ya se fue mucho del nivel roto (late breakout)

---

## 2) Estrategia: INTRADAY_PULLBACK (retroceso dentro de tendencia)

### 2.1) Qué significa

Busca entrar cuando una tendencia intradía hace un retroceso controlado
y el precio empieza a reanudar la dirección.

### 2.2) Condiciones base (evaluadas por tu evaluator)

- EMA20 vs EMA50 define trendUp / trendDown
- Pullback razonable:
  - MIN_PULLBACK (0.3%)
  - MAX_PULLBACK (1.5%)
- RSI en rango moderado (tu rango actual 35–65)

### 2.3) Campos clave

- **entry_reference:** normalmente price (último close)
- **invalidation_level:** último swing fractal en contra (stop estructural)
- **target_level:** swing a favor o price ± ATR

### 2.4) Entrada práctica recomendada (muy importante)

No entrar con el primer "ok", sino con confirmación.

✅ **Confirmación estándar:**
- **trendUp:** precio vuelve a estar >= EMA20
- **trendDown:** precio vuelve a estar <= EMA20
- **ideal:** vela de 15m cierra reanudando dirección

### 2.5) Stop

invalidation_level (swing low/high).

### 2.6) Take Profit

target en target_level (normalmente swing a favor).

### 2.7) Cuándo NO entrar aunque sea VALID

Evitar si:

- el retroceso ocurre cerca de una news fuerte
- el precio está muy alejado de EMA50 (sobre-extensión)
- el target es pequeño (aunque sea valid, preferir RR alto)

---

## 3) Estrategia: INTRADAY_TREND (tendencia estable)

### 3.1) Qué significa

Busca entrar en continuidad intradía cuando:

- EMA20 > EMA50
- price >= EMA20
- EMA20 slope > 0 (o <0 para short)

Es una estrategia "más conservadora" de momentum.

### 3.2) Campos clave

- **entry_reference:** normalmente price
- **invalidation_level:** swing fractal contra dirección
- **target_level:** 1R o ATR (lo que sea mayor)

### 3.3) Entrada práctica

✅ **Entrada típica:**
- Si **trendUp:** buy cuando el precio está sobre EMA20 y el slope EMA20 es positivo.
- Si **trendDown:** sell cuando está bajo EMA20 y slope negativo.

**Confirmación recomendada:**
- esperar que la vela de 15m cierre a favor de la tendencia
- o esperar pullback menor al EMA20

### 3.4) Stop

invalidation_level.

### 3.5) Take Profit

target en target_level.

**Alternativa:** trailing stop usando EMA20 o swings.

### 3.6) Cuándo NO entrar aunque sea VALID

Evitar si:

- la pendiente de EMA20 es muy baja (tendencia "floja")
- price está pegado al target (room mínimo)
- estás cerca de máximos históricos / resistencia mayor (si luego agregás filtro)

---

## 4) Decisión final (modo humano)

### EXECUTE

Si:

- setup_state = VALID
- RR >= 1.5
- stopPct correcto
- rewardPct >= 0.8
- score alto (ej. >70)
- confirmación visual coherente con estrategia

### WAIT

Si:

- setup_state = INCOMPLETE
- reason_codes:
  - CHASING_PRICE
  - LOW_ROOM_TO_TARGET
  - MISSING_INVALIDATION

### SKIP

Si:

- setup_state = INVALID
- reason_codes:
  - STOP_TOO_WIDE
  - STOP_TOO_TIGHT
  - RR_TOO_LOW

---

## 5) Recomendación futura: filtros extra (próximas versiones)

Si más adelante querés mejorar precisión y reducir falsos positivos:

- Filtro por volumen relativo (RVOL)
- Filtro por rango vs ATR (evitar días sin movimiento)
- Filtro por tendencia daily (alinear 15m con 1D)
- Evitar horarios sin liquidez (primeros 15m, lunch, últimos 15m)
- Evitar operativa en eventos macro / earnings

---

## Siguiente paso (muy útil)

Ahora que tenés los docs listos, podemos crear también:

✅ **`EXAMPLES.intraday-responses.md`**  
con 10 ejemplos simulados de señales (VALID/INCOMPLETE/INVALID) y cómo se decide (EXECUTE/WAIT/SKIP).

Eso te va a ayudar muchísimo a entrenar el "ojo" sin arriesgar dinero.

¿Querés que lo armemos?