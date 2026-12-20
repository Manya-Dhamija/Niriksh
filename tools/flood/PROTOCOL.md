FLOOD YEARLY MODEL - rules fixed before any fit
Target: ISRO annual flood area, district x year, 1998-2023. Transform log(area+300 ha), districts with mean > 1000 ha.
Development years 1998-2018: all choices (features, ridge strength) by leave-one-year-out inside these years only.
Locked test 2019-2023: opened ONCE, after the choice is frozen. Every fit for it uses 1998-2018 only.
Baselines: (a) district mean of training years, (b) last year's value, (c) district mean + linear trend.
Two modes: HINDCAST (river and rain of that monsoon known) and PRESEASON (only data up to 31 May).
Skill = 1 - SSE(model)/SSE(baseline a). A mode with skill <= 0 on either set is NOT shipped as a forecast; climatology odds are used instead.
Known weakness: number of satellite passes rose over time, so trends in the ISRO area may be partly observation.

SOLAR - rules fixed before looking at any measured result
Develop on: PVDAQ 9068 (4.7 MW single-axis tracker, Colorado), years to end 2019.
Locked: 9068 from 2020; PVDAQ 2107 (fixed 25 deg, California); CAG-audited 4 x 100 MW Ananthapuramu II 2019-22; NSM Batch I and II fleet averages (IIASA study, 33 plants).
Physics may change only if the published method is better founded; no free factor is fitted to the locked plants.
FROZEN before opening locked plants: Perez sky; sunlight = plain average of NASA POWER and the 5 km satellite series (ERA5 where no satellite); losses = the app's defaults (other 8%, soiling 0.35%/day with 14-day cleaning, inverter 98.3%, AC 1.5%).
NSM plants: DC size from the module counts in Table A.1 (median of plants with full counts: Batch I 1.05, Batch II 1.11), weather 2014, module type and tilt from the table, age loss 2%.
