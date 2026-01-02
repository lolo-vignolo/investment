
---

# ✅ README #2 — `README.intraday-interpretation.md`

Este es el que te va a servir para “**cómo leer la respuesta y decidir si invertir**”.

```md
# Cómo interpretar señales intraday (15m) — Guía práctica (v1.0)

Esta guía explica cómo leer una respuesta de la Intraday Signals API y tomar una decisión de trading:
- Entrar (EXECUTE)
- Esperar (WAIT)
- Descartar (SKIP)

> La API entrega setups. La ejecución siempre requiere disciplina: stop, size y reglas.

---

## 1) Lo primero que mirás: `setup_state`

### ✅ VALID → “tradeable”
La señal cumple los mínimos:
- stop razonable
- room suficiente
- RR aceptable
- no estás chasing price
=> Se puede ejecutar con plan definido.

### 🟡 INCOMPLETE → “prometedor pero aún NO”
El setup existe pero no está “bien posicionado”:
- falta room
- estás tarde vs EMA20
- o faltan niveles confiables

=> Se espera que el mercado se acomode para que pase a VALID.

### ❌ INVALID → “descartar”
No cumple reglas mínimas:
- stop demasiado grande o demasiado chico
- RR malo

=> Se descarta (a menos que el mercado cambie mucho y se regenere otra señal).

---

## 2) Lectura rápida del plan de trade (Key Levels)

Siempre hay 3 niveles base:

- `entry_reference`: precio de referencia para entrar
- `invalidation_level`: stop conceptual
- `target_level`: objetivo

### Qué hacer con ellos
- Entrada: cerca del `entry_reference` o cuando se confirme el setup (según estrategia)
- Stop: en `invalidation_level` (no moverlo salvo plan)
- TP: en `target_level` (o parcial + trailing)

---

## 3) Validaciones numéricas clave

### 3.1 RR (`assessment.rr.rr_ratio`)
Es la métrica más importante.

RR = rewardAbs / stopAbs

- RR >= 2.0 → excelente (GOOD)
- 1.5 <= RR < 2.0 → aceptable (OK)
- RR < 1.5 → malo (LOW) → INVALID

Interpretación:
- RR=2.0 → por cada $1 arriesgado, se espera ganar $2.

---

### 3.2 StopPct (`assessment.risk.stop_distance_pct`)
Reglas intraday:

- stopPct < 0.25% → STOP_TOO_TIGHT (te saca el ruido)
- stopPct > 1.2% → STOP_TOO_WIDE (trade caro)
- rango sano: ~0.25% a 1.2%

---

### 3.3 Room (`assessment.reward.target_distance_pct`)
Room mínimo requerido:
- rewardPct >= 0.8%

Si rewardPct < 0.8%:
- LOW_ROOM_TO_TARGET (INCOMPLETE)
Interpretación:
- aunque RR sea decente, el recorrido es chico → hay poco margen.

---

### 3.4 Chasing price (`assessment.entry.dist_to_ema20_pct`)
Si estás muy lejos de EMA20:
- setup_state = INCOMPLETE
- reason_code = CHASING_PRICE

Interpretación:
- llegaste tarde al movimiento
- alto riesgo de pullback antes de continuar

---

## 4) Cómo decidir (Checklist de ejecución)

### ✅ Entrar (EXECUTE) cuando:
- setup_state = VALID
- RR >= 1.5 (ideal >= 2.0)
- stopPct en rango
- rewardPct >= 0.8%
- score.total alto (ej. > 70)

### 🟡 Esperar (WAIT) cuando:
- setup_state = INCOMPLETE
- reason_codes incluyen:
  - CHASING_PRICE
  - LOW_ROOM_TO_TARGET
- Se espera:
  - acercamiento a EMA20 (mejor entry)
  - breakout adicional que aumente target
  - nueva señal con mejores condiciones

### ❌ Descartar (SKIP) cuando:
- setup_state = INVALID
- reason_codes incluyen:
  - STOP_TOO_WIDE
  - STOP_TOO_TIGHT
  - RR_TOO_LOW

---

## 5) Cómo interpretar `reason_codes`

### `CHASING_PRICE`
Estás demasiado lejos de EMA20.
- Esperar pullback / consolidación para una mejor entrada.

### `LOW_ROOM_TO_TARGET`
El target está muy cerca.
- Esperar rompimiento hacia un target más lejano.

### `STOP_TOO_TIGHT`
Stop demasiado corto.
- Puede ser falso stop, alto ruido.
- Esperar estructura o invalidación más lógica.

### `STOP_TOO_WIDE`
Stop demasiado grande.
- Riesgo alto, tamaño debe ser menor, trade poco eficiente.

### `RR_TOO_LOW`
El trade es desfavorable:
- arriesgas mucho para ganar poco.

---

## 6) Cómo usar el `score.total`

El score es para rankear señales.

Guía sugerida:
- 80–100 → top setup
- 65–79 → bueno
- 50–64 → dudoso
- < 50 → evitar

Nota:
- Un score alto no reemplaza RR/stop/room.
- Score se usa para ordenar y priorizar.

---

## 7) Ejemplos de interpretación

### Ejemplo A (VALID)
- RR = 2.1
- stopPct = 0.7%
- rewardPct = 1.4%
- distEma20 = 0.1%
- score = 87
=> EXECUTE

---

### Ejemplo B (INCOMPLETE)
- distEma20 = 2.0% (CHASING_PRICE)
- rewardPct = 0.6% (LOW_ROOM_TO_TARGET)
=> WAIT

---

### Ejemplo C (INVALID)
- stopPct = 1.3% (STOP_TOO_WIDE)
- rr = 0.8 (RR_TOO_LOW)
=> SKIP

---

## 8) Recomendaciones mínimas de ejecución

- Nunca ejecutar sin stop (invalidation_level).
- Nunca arriesgar más del presupuesto diario.
- Usar sizing por stopAbs:
  qty = floor( maxLoss / stopAbs )
- Considerar slippage y comisiones.
- Evitar operar señales “viejas” (late detection).

---
