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
