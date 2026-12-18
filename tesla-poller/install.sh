#!/bin/bash
# ============================================
# Tesla Poller - Installation Script
# Run on the Hostinger VPS (srv1433869) as root
# ============================================

set -e

echo "=== AlpacApps Tesla Poller - Installation ==="

WORKER_DIR="/opt/tesla-poller"

# ---- Prerequisites ----
echo ""
echo "Checking prerequisites..."

if ! command -v node &> /dev/null; then
    echo "ERROR: Node.js not installed."
    exit 1
fi
echo "  Node.js: $(node --version)"

# ---- Directory Setup ----
echo ""
echo "Setting up directories..."
mkdir -p "$WORKER_DIR"

# ---- Copy Worker Files ----
echo "Copying worker files..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cp "$SCRIPT_DIR/worker.js" "$WORKER_DIR/"
cp "$SCRIPT_DIR/package.json" "$WORKER_DIR/"

# ---- Install Dependencies ----
echo ""
echo "Installing dependencies..."
cd "$WORKER_DIR"
npm install

# ---- Set Ownership ----
chown -R bugfixer:bugfixer "$WORKER_DIR"

# ---- Environment File ----
ENV_FILE="$WORKER_DIR/.env"
if [ ! -f "$ENV_FILE" ]; then
    echo ""
    echo "Creating environment file..."
    cat > "$ENV_FILE" << 'ENVEOF'
SUPABASE_URL=https://aphrrfprbixmhissnjfn.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
POLL_INTERVAL_MS=900000
TESLA_TRACKED_VEHICLES=Casper,Sloop,Brisa Branca
TESLA_DAILY_VEHICLES=Cygnus
TESLA_PRIORITY_VEHICLES=Brisa Branca
TESLA_PRIORITY_DATA_BUDGET=450
PRIORITY_PARKED_RECHECK_MS=1800000
SITE_LAT=30.131046
SITE_LON=-97.460232
SITE_RADIUS_M=150
TESLA_MONTHLY_TARGET=4000
IDLE_DATA_INTERVAL_MS=7200000
API_DELAY_MS=2000
TESLA_MONTHLY_CALL_CAP=5000
TESLA_WARN_PCT=0.90
TESLA_CRIT_PCT=0.97
TESTEL_URL=https://testel.alpacapps.workers.dev
TESTEL_SECRET=your-testel-shared-secret
ENVEOF
    chown bugfixer:bugfixer "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    echo "  Created $ENV_FILE - PLEASE EDIT WITH YOUR API KEYS"
else
    echo "  Environment file already exists at $ENV_FILE"
fi

# ---- Systemd Service ----
echo ""
echo "Installing systemd service..."
cp "$SCRIPT_DIR/tesla-poller.service" /etc/systemd/system/tesla-poller.service
systemctl daemon-reload
echo "  Service installed"

# ---- Summary ----
echo ""
echo "============================================"
echo "Installation complete!"
echo ""
echo "Next steps:"
echo "  1. Edit /opt/tesla-poller/.env with SUPABASE_SERVICE_ROLE_KEY"
echo ""
echo "  2. Start the service:"
echo "     systemctl enable tesla-poller"
echo "     systemctl start tesla-poller"
echo ""
echo "  3. Check logs:"
echo "     journalctl -u tesla-poller -f"
echo "============================================"
