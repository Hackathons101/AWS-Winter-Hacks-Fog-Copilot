# Known limits: lite tracker

- **No distance or time-to-collision.** A distant vehicle growing slowly can trigger a caution, and a fast approach is not escalated by itself. It only becomes critical through `ruleSpeedVsVisibility` when speed is also too high for the visibility.
- **Detection latency.** A vehicle that changes lane, or an object that appears already close, is not caught until 4-5 detection results have accumulated (about 0.5 s at 10 FPS).
- **Detector stability.** Box-height growth depends on a stable detector. Tune `growthRatio` and `minPresent` on your clips.
- **Lead switching.** The history buffer holds the height of whichever vehicle was the lead in each result. If the lead changes between vehicles, the growth signal can be spurious or missed.
- **Upgrade path.** A real tracker (IoU matching, distance, time-to-collision, stopped-vehicle detection) can replace `LiteTracker` without changing the risk engine's inputs. Change one import in `orchestrator.ts`.
