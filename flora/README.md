# Flora

- Table: `flora` (+ `flora_location_history`, `flora_care_log`) — see the FLORA section in `../supabase-migrations.sql`. Run that section in the Supabase SQL Editor, then register the `flora` resource in the API gateway (see `../API.md`).
- Page: https://alpacaplayhouse.com/flora/ — links to Plant Care.
- Plant Care: https://alpacaplayhouse.com/flora/plantcare/ — the 12 plants photographed by Amber Coleman (emailed Dec 13, 2026; originals 2665.jpg–2676.jpg). Each card sets the plant's space (dropdown of the live `spaces` list — changing it moves the plant), health, light, watering, last watered, problem, care notes and reminder email.
- Future, recorded 2026-12-13, not yet built: automated reminder emails for plants with problems / overdue watering (source: `flora.health_status='problem'`, `flora_care_log.problem_flag=true`, `next_water_due_on` past due, sent to `flora.remind_email`); camera checks that look at the plants and note problems (`flora.camera_id`, `last_camera_check_at`, `last_camera_note`, `flora_care_log.action='camera_check'`).
