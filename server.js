import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// ============================================================================
// Load Region Definitions
// ============================================================================
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const regionsPath = path.join(__dirname, 'src', 'regions.json');
const regions = JSON.parse(fs.readFileSync(regionsPath, 'utf-8'));
const regionById = new Map(regions.map((r) => [r.id, r]));

// ============================================================================
// Socket.IO Multiplayer Server (Dedicated Port 3086)
// ============================================================================
const PORT = 3086;
const TELEPORT_COOLDOWN_MS = 500;
const REGION_DETECT_RADIUS = 15;

const io = new Server(PORT, {
  cors: { origin: '*' },
});

// Active connected players keyed by socket.id
const players = {};

function countPlayersPerRegion(playerMap) {
  const counts = {};
  for (const r of regions) {
    counts[r.id] = 0;
  }
  for (const p of Object.values(playerMap)) {
    if (p.region && counts[p.region] !== undefined) {
      counts[p.region]++;
    }
  }
  return counts;
}

function detectNearestRegion(x, z, currentRegion) {
  for (const r of regions) {
    const dx = x - r.position[0];
    const dz = z - r.position[2];
    if (Math.hypot(dx, dz) <= REGION_DETECT_RADIUS) {
      return r.id;
    }
  }
  return currentRegion;
}

// ============================================================================
// Socket Event Handlers
// ============================================================================
io.on('connection', (socket) => {
  // Register newly connected player at Central Plaza spawn
  players[socket.id] = {
    pos: [0, 0, 8],
    yaw: 0,
    region: 'plaza',
    lastTeleport: 0,
  };

  const counts = countPlayersPerRegion(players);

  // Send initial world snapshot to the new client
  socket.emit('init', {
    id: socket.id,
    players,
    counts,
  });

  // Notify other clients of the new player and broadcast updated counts
  socket.broadcast.emit('joined', socket.id, players[socket.id]);
  io.emit('counts', counts);

  // Handle periodic player movement updates
  socket.on('move', (data) => {
    const player = players[socket.id];
    if (!player || !data || !Array.isArray(data.pos) || data.pos.length < 3) return;

    player.pos = [Number(data.pos[0]) || 0, Number(data.pos[1]) || 0, Number(data.pos[2]) || 0];
    player.yaw = Number(data.yaw) || 0;

    const prevRegion = player.region;
    player.region = detectNearestRegion(player.pos[0], player.pos[2], prevRegion);

    socket.broadcast.emit('moved', socket.id, {
      pos: player.pos,
      yaw: player.yaw,
      region: player.region,
    });

    if (player.region !== prevRegion) {
      io.emit('counts', countPlayersPerRegion(players));
    }
  });

  // Validate and process teleport requests (region existence, lock check, 500ms cooldown)
  socket.on('teleport', (regionId) => {
    const player = players[socket.id];
    const region = regionById.get(regionId);
    const now = Date.now();

    if (
      !player ||
      !region ||
      region.locked ||
      now - player.lastTeleport < TELEPORT_COOLDOWN_MS
    ) {
      socket.emit('teleportAck', {
        ok: false,
        reason: 'Region is locked or on cooldown',
      });
      return;
    }

    player.region = regionId;
    player.pos = [region.position[0], 0, region.position[2]];
    player.yaw = (region.yaw * Math.PI) / 180;
    player.lastTeleport = now;

    socket.emit('teleportAck', { ok: true, regionId });
    socket.broadcast.emit('moved', socket.id, {
      pos: player.pos,
      yaw: player.yaw,
      region: player.region,
    });
    io.emit('counts', countPlayersPerRegion(players));
  });

  // Clean up player state on disconnect and update counts
  socket.on('disconnect', () => {
    delete players[socket.id];
    socket.broadcast.emit('left', socket.id);
    io.emit('counts', countPlayersPerRegion(players));
  });
});

console.log(`Metaverse Map Socket.IO server listening on http://localhost:${PORT}`);
