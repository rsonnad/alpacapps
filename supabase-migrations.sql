-- AlpacApps SSO Authentication Migrations
-- Run these in your Supabase SQL Editor in order

-- ============================================
-- STEP 1: Create app_users table
-- ============================================
CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'resident' CHECK (role IN ('admin', 'staff', 'resident', 'associate')),
  invited_by UUID REFERENCES app_users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_login_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_app_users_auth_user_id ON app_users(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_app_users_email ON app_users(email);

-- ============================================
-- STEP 2: Create user_invitations table
-- ============================================
CREATE TABLE IF NOT EXISTS user_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'resident' CHECK (role IN ('admin', 'staff', 'resident', 'associate')),
  invited_by UUID REFERENCES app_users(id),
  invited_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '7 days'),
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked'))
);

CREATE INDEX IF NOT EXISTS idx_user_invitations_email ON user_invitations(email);
CREATE INDEX IF NOT EXISTS idx_user_invitations_status ON user_invitations(status);

-- ============================================
-- STEP 3: Create trigger function for new user signup
-- ============================================
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  invitation_record user_invitations%ROWTYPE;
BEGIN
  -- Check if there's a pending invitation for this email
  SELECT * INTO invitation_record
  FROM user_invitations
  WHERE email = NEW.email
    AND status = 'pending'
    AND expires_at > NOW()
  LIMIT 1;

  IF invitation_record.id IS NOT NULL THEN
    -- Create app_user record with invited role
    INSERT INTO app_users (auth_user_id, email, display_name, role, invited_by)
    VALUES (
      NEW.id,
      NEW.email,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
      invitation_record.role,
      invitation_record.invited_by
    );

    -- Mark invitation as accepted
    UPDATE user_invitations
    SET status = 'accepted'
    WHERE id = invitation_record.id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Create trigger on auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION handle_new_user();

-- ============================================
-- STEP 4: Enable RLS on new tables
-- ============================================
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_invitations ENABLE ROW LEVEL SECURITY;

-- ============================================
-- STEP 5: RLS Policies for app_users
-- ============================================

-- Users can read their own record
CREATE POLICY "Users can read own record" ON app_users
  FOR SELECT
  USING (auth.uid() = auth_user_id);

-- Admins can read all user records
CREATE POLICY "Admins can read all users" ON app_users
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- Admins can insert new users
CREATE POLICY "Admins can insert users" ON app_users
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- Admins can update users
CREATE POLICY "Admins can update users" ON app_users
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- Admins can delete other users (not themselves)
CREATE POLICY "Admins can delete other users" ON app_users
  FOR DELETE
  USING (
    auth_user_id != auth.uid() AND
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- ============================================
-- STEP 6: RLS Policies for user_invitations
-- ============================================

-- Admins can do everything with invitations
CREATE POLICY "Admins can manage invitations" ON user_invitations
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- ============================================
-- STEP 7: Update RLS Policies for existing tables
-- ============================================

-- First, drop old overly permissive policies if they exist
DROP POLICY IF EXISTS "Public read access" ON spaces;
DROP POLICY IF EXISTS "Public read access" ON assignments;
DROP POLICY IF EXISTS "Public read access" ON people;
DROP POLICY IF EXISTS "Public read access" ON photos;
DROP POLICY IF EXISTS "Public read access" ON photo_spaces;
DROP POLICY IF EXISTS "Public read access" ON photo_requests;

-- SPACES: Public sees listed + secret (for direct links), staff sees all
CREATE POLICY "Public and staff read spaces" ON spaces
  FOR SELECT
  USING (
    -- Public: listed non-secret spaces for browsing
    (is_listed = true AND is_secret = false AND can_be_dwelling = true)
    -- Secret spaces accessible by direct ID (for shareable links)
    OR (is_secret = true AND can_be_dwelling = true)
    -- Staff/Admin: see everything
    OR EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid())
  );

-- Only admins can modify spaces
CREATE POLICY "Admins can modify spaces" ON spaces
  FOR INSERT UPDATE DELETE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- ASSIGNMENTS: Only staff/admin can read
CREATE POLICY "Staff can read assignments" ON assignments
  FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid())
  );

CREATE POLICY "Admins can modify assignments" ON assignments
  FOR INSERT UPDATE DELETE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- PEOPLE: Only staff/admin can read (contains personal info)
CREATE POLICY "Staff can read people" ON people
  FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid())
  );

CREATE POLICY "Admins can modify people" ON people
  FOR INSERT UPDATE DELETE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- PHOTOS: Public can read (they appear on listings)
CREATE POLICY "Public read photos" ON photos
  FOR SELECT
  USING (true);

CREATE POLICY "Admins can modify photos" ON photos
  FOR INSERT UPDATE DELETE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- PHOTO_SPACES: Public can read
CREATE POLICY "Public read photo_spaces" ON photo_spaces
  FOR SELECT
  USING (true);

CREATE POLICY "Admins can modify photo_spaces" ON photo_spaces
  FOR INSERT UPDATE DELETE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- PHOTO_REQUESTS: Only staff/admin can see
CREATE POLICY "Staff can read photo_requests" ON photo_requests
  FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid())
  );

CREATE POLICY "Admins can modify photo_requests" ON photo_requests
  FOR INSERT UPDATE DELETE
  USING (
    EXISTS (
      SELECT 1 FROM app_users
      WHERE auth_user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- ============================================
-- STEP 8: Update storage bucket policies
-- ============================================
-- Run these in Storage > Policies in Supabase dashboard
-- Or use the SQL below (adjust bucket name if different)

-- Keep public read for housephotos
-- DROP POLICY IF EXISTS "Allow public uploads" ON storage.objects;
-- DROP POLICY IF EXISTS "Allow public deletes" ON storage.objects;

-- CREATE POLICY "Admins can upload photos" ON storage.objects
--   FOR INSERT
--   WITH CHECK (
--     bucket_id = 'housephotos' AND
--     EXISTS (
--       SELECT 1 FROM app_users
--       WHERE auth_user_id = auth.uid()
--       AND role = 'admin'
--     )
--   );

-- CREATE POLICY "Admins can delete photos" ON storage.objects
--   FOR DELETE
--   USING (
--     bucket_id = 'housephotos' AND
--     EXISTS (
--       SELECT 1 FROM app_users
--       WHERE auth_user_id = auth.uid()
--       AND role = 'admin'
--     )
--   );

-- ============================================
-- STEP 9: Create your first admin user
-- ============================================
-- After you've:
-- 1. Set up Google OAuth in Supabase
-- 2. Signed in with your Google account once
-- Run this to make yourself an admin:

-- First, find your auth.users ID:
-- SELECT id, email FROM auth.users WHERE email = 'your-email@gmail.com';

-- Then insert yourself as admin:
-- INSERT INTO app_users (auth_user_id, email, display_name, role)
-- VALUES ('YOUR-AUTH-USER-UUID-HERE', 'your-email@gmail.com', 'Your Name', 'admin');

-- ============================================
-- DONE! Next steps:
-- 1. Go to Supabase Dashboard > Authentication > Providers
-- 2. Enable Google provider
-- 3. Set up OAuth credentials in Google Cloud Console
-- 4. Configure redirect URLs in Supabase
-- 5. Deploy the app and test!
-- ============================================

-- ============================================
-- FLORA: plant inventory, location, condition and care
-- Added 2026-12-13. One row per plant. A plant's current space is
-- flora.space_id (change it to move the plant); every move is also
-- logged in flora_location_history. Care / problem entries go in
-- flora_care_log — rows with problem_flag = true, and flora rows with
-- health_status = 'problem', are the source for the automated
-- problem-reminder emails (reminder worker, future). Camera fields
-- are for the future camera plant checks.
-- ============================================
CREATE TABLE IF NOT EXISTS flora (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  species TEXT,
  photo_url TEXT,
  source_photo TEXT,
  space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  health_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (health_status IN ('healthy', 'watch', 'problem', 'unknown')),
  light_needs TEXT
    CHECK (light_needs IN ('bright_direct', 'bright_indirect', 'medium', 'low')),
  water_frequency TEXT
    CHECK (water_frequency IN ('daily', 'every_2_3_days', 'weekly', 'every_2_weeks', 'when_dry')),
  last_watered_on DATE,
  next_water_due_on DATE,
  problem_notes TEXT,
  care_notes TEXT,
  remind_email TEXT,
  camera_id TEXT,
  last_camera_check_at TIMESTAMPTZ,
  last_camera_note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_flora_space_id ON flora(space_id);
CREATE INDEX IF NOT EXISTS idx_flora_health_status ON flora(health_status);
CREATE INDEX IF NOT EXISTS idx_flora_next_water_due_on ON flora(next_water_due_on);

CREATE TABLE IF NOT EXISTS flora_location_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flora_id UUID NOT NULL REFERENCES flora(id) ON DELETE CASCADE,
  from_space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  to_space_id UUID REFERENCES spaces(id) ON DELETE SET NULL,
  moved_by TEXT,
  note TEXT,
  moved_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_flora_location_history_flora ON flora_location_history(flora_id);

CREATE TABLE IF NOT EXISTS flora_care_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flora_id UUID NOT NULL REFERENCES flora(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('watered', 'moved', 'checked', 'problem', 'treated', 'photo', 'camera_check', 'note')),
  note TEXT,
  problem_flag BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_flora_care_log_flora ON flora_care_log(flora_id);
CREATE INDEX IF NOT EXISTS idx_flora_care_log_problems ON flora_care_log(problem_flag) WHERE problem_flag = true;

ALTER TABLE flora ENABLE ROW LEVEL SECURITY;
ALTER TABLE flora_location_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE flora_care_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read flora" ON flora FOR SELECT USING (true);
CREATE POLICY "Staff can modify flora" ON flora FOR ALL
  USING (EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid()));
CREATE POLICY "Public can read flora location history" ON flora_location_history FOR SELECT USING (true);
CREATE POLICY "Staff can modify flora location history" ON flora_location_history FOR ALL
  USING (EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid()));
CREATE POLICY "Public can read flora care log" ON flora_care_log FOR SELECT USING (true);
CREATE POLICY "Staff can modify flora care log" ON flora_care_log FOR ALL
  USING (EXISTS (SELECT 1 FROM app_users WHERE auth_user_id = auth.uid()));

-- Seed: the 12 plants photographed by Amber Coleman, emailed 2026-12-13.
-- Names/species are tentative identifications from the photos; spaces are
-- unassigned until set on https://alpacaplayhouse.com/flora/plantcare/
INSERT INTO flora (name, species, photo_url, source_photo) VALUES
  ('Golden pothos', 'Epipremnum aureum', '/flora/plantcare/img/2665.jpg', '2665.jpg'),
  ('Money tree', 'Pachira aquatica', '/flora/plantcare/img/2666.jpg', '2666.jpg'),
  ('Curly spider plant', 'Chlorophytum comosum ''Bonnie''', '/flora/plantcare/img/2667.jpg', '2667.jpg'),
  ('Bromeliad', 'Guzmania', '/flora/plantcare/img/2668.jpg', '2668.jpg'),
  ('Christmas cactus', 'Schlumbergera', '/flora/plantcare/img/2669.jpg', '2669.jpg'),
  ('Calathea', 'Calathea / prayer plant', '/flora/plantcare/img/2670.jpg', '2670.jpg'),
  ('Palm', 'Areca / parlor palm', '/flora/plantcare/img/2671.jpg', '2671.jpg'),
  ('Norfolk Island pine', 'Araucaria heterophylla', '/flora/plantcare/img/2672.jpg', '2672.jpg'),
  ('Monstera', 'Monstera deliciosa', '/flora/plantcare/img/2673.jpg', '2673.jpg'),
  ('Rubber plant', 'Ficus elastica', '/flora/plantcare/img/2674.jpg', '2674.jpg'),
  ('Succulents — tray', 'Mixed succulents', '/flora/plantcare/img/2675.jpg', '2675.jpg'),
  ('Succulents — pencil cactus mix', 'Mixed succulents / Euphorbia tirucalli', '/flora/plantcare/img/2676.jpg', '2676.jpg')
ON CONFLICT DO NOTHING;

-- ============================================
-- FLORA update 2026-12-13: prescription column, spaces identified
-- from the photo backgrounds, and symptoms seen in the photos.
-- Spaces filled only where the background identifies the room:
-- palm, monstera, rubber plant and the pencil-cactus succulents are
-- by the living-room window / glass coffee table; the Norfolk pine
-- and the succulent tray are on the dining-room table. The rest were
-- photographed gathered on the dining table, so their home space is
-- not identifiable from the photos and stays unassigned.
-- ============================================
ALTER TABLE flora ADD COLUMN IF NOT EXISTS prescription TEXT;

UPDATE flora SET space_id = 'aa89bb7d-9f1a-474a-be66-a293b6296db8' WHERE source_photo IN ('2671.jpg', '2673.jpg', '2674.jpg', '2676.jpg');
UPDATE flora SET space_id = 'e25ea2ef-9f31-44e6-8453-b17476dc2a29' WHERE source_photo IN ('2672.jpg', '2675.jpg');

UPDATE flora SET health_status = 'watch', problem_notes = 'One frond yellowing' WHERE source_photo = '2671.jpg';
UPDATE flora SET health_status = 'problem', problem_notes = 'Leaves drooping, soil looks dry, fallen leaves in the pot' WHERE source_photo = '2674.jpg';

INSERT INTO flora_care_log (flora_id, action, note, problem_flag)
SELECT id, 'problem', 'A few yellowing leaves — check watering (photo, Dec 2026)', true FROM flora WHERE source_photo = '2665.jpg';
INSERT INTO flora_care_log (flora_id, action, note, problem_flag)
SELECT id, 'problem', 'One frond yellowing (photo, Dec 2026)', true FROM flora WHERE source_photo = '2671.jpg';
INSERT INTO flora_care_log (flora_id, action, note, problem_flag)
SELECT id, 'problem', 'Leaves drooping, soil looks dry, fallen leaves in the pot (photo, Dec 2026)', true FROM flora WHERE source_photo = '2674.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Water when the top inch of soil is dry, about weekly. Feed monthly in spring/summer. Trim long vines to keep it full; cuttings root in water.' WHERE source_photo = '2665.jpg';
UPDATE flora SET prescription = 'Bright indirect light, rotate weekly. Water every 1–2 weeks, let the top half of the soil dry. Well-draining pot, empty the saucer. Mist or group with other plants for humidity.' WHERE source_photo = '2666.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Keep lightly moist, water about weekly. Brown tips usually mean dry air or tap-water salts — use filtered/rain water and mist. Hang or elevate so the curls can trail.' WHERE source_photo = '2667.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Keep the central cup filled with fresh water, change it weekly. Water the soil sparingly, never soggy. The flower lasts months; after it fades, keep the plant for its pups.' WHERE source_photo = '2668.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Water when the top inch is dry. A pink bud is forming — do not move the plant while it is budding, buds drop with changes. Cool nights and long, uninterrupted dark in fall trigger blooms.' WHERE source_photo = '2669.jpg';
UPDATE flora SET prescription = 'Medium to bright indirect light, never direct sun. Keep evenly moist with filtered or rain water, never let it dry out. High humidity — mist or stand on a pebble tray. Leaves fold up at night, that is normal.' WHERE source_photo = '2670.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Water about weekly, keep lightly moist, drain well. Mist fronds and check the undersides for spider mites. Remove only fully yellow fronds.' WHERE source_photo = '2671.jpg';
UPDATE flora SET prescription = 'Bright light, a few hours of gentle sun. Water when the top inch is dry, never let it go fully dry. High humidity — dry indoor air drops needles. Take the ornaments off after the holidays and rotate weekly.' WHERE source_photo = '2672.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Water every 1–2 weeks, let the top 2 inches dry. Give it a pole or support to climb. Wipe the leaves monthly so they can take in light.' WHERE source_photo = '2673.jpg';
UPDATE flora SET prescription = 'Bright indirect light. Water every 1–2 weeks, let the soil mostly dry between waterings. Wipe leaves clean. Drooping leaves usually mean thirst — check the soil before anything else.' WHERE source_photo = '2674.jpg';
UPDATE flora SET prescription = 'Brightest light available, direct sun is fine. Water sparingly, every 2–3 weeks, and only when fully dry. Drainage is essential — never leave them sitting in water.' WHERE source_photo = '2675.jpg';
UPDATE flora SET prescription = 'Bright direct light. Water sparingly, every 2–3 weeks, less in winter. Handle the pencil cactus with gloves — its milky sap irritates skin. Keep in a free-draining pot.' WHERE source_photo = '2676.jpg';

-- FLORA PHOTOS (append-only): every photo ever added for a plant.
-- Nothing is overwritten; the timelapse player reads this table in
-- taken_at order and the plant's current photo is the newest row.
-- Records of ALL user additions: flora_care_log is the append-only ledger
-- (notes, symptoms, photos, waterings, prescription changes),
-- flora_location_history holds every space change, flora holds only
-- current state. The Bridgit applet mirrors these tables in on-device
-- SQLite and syncs insert-only rows up to this cloud (Supabase) store.
create table if not exists public.flora_photos (
  id uuid primary key default gen_random_uuid(),
  flora_id uuid not null references public.flora(id) on delete cascade,
  photo_url text not null,
  source text not null default 'user',
  added_by_name text,
  added_by_email text,
  taken_at timestamptz not null default now(),
  is_current boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists flora_photos_plant_idx on public.flora_photos (flora_id, taken_at);
alter table public.flora_photos enable row level security;
drop policy if exists "flora_photos public read" on public.flora_photos;
create policy "flora_photos public read" on public.flora_photos for select using (true);
drop policy if exists "flora_photos staff write" on public.flora_photos;
create policy "flora_photos staff write" on public.flora_photos for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
insert into public.flora_photos (flora_id, photo_url, source, added_by_name, taken_at)
select id, photo_url, 'user', 'Amber Coleman', timestamptz '2026-12-13 12:00:00-06'
from public.flora where photo_url is not null
on conflict do nothing;
