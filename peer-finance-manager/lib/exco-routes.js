const {
  listExcoPositions,
  listExcoRoles,
  createExcoRole,
  deleteExcoRole,
  createExcoPosition,
  updateExcoPosition,
  deleteExcoPosition,
  reorderExcoPositions,
} = require("./exco-service");

function registerExcoRoutes(app, { requireAdmin, requireCooperativeViewOrExco, restoreOrgContext }) {
  app.get("/api/exco", requireCooperativeViewOrExco, restoreOrgContext, (req, res) => {
    try {
      res.json({ positions: listExcoPositions(), roles: listExcoRoles() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/exco/roles", requireAdmin, restoreOrgContext, (req, res) => {
    try {
      res.status(201).json({ roles: createExcoRole(req.body?.title) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/exco/roles/:id", requireAdmin, restoreOrgContext, (req, res) => {
    try {
      res.json({ roles: deleteExcoRole(req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/exco", requireAdmin, restoreOrgContext, (req, res) => {
    try {
      const { title, memberId, tenureYears, appointedOn, dashboardAccess } = req.body || {};
      const position = createExcoPosition({ title, memberId, tenureYears, appointedOn, dashboardAccess });
      res.status(201).json({ position });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.patch("/api/exco/:id", requireAdmin, restoreOrgContext, (req, res) => {
    try {
      res.json({ position: updateExcoPosition(req.params.id, req.body || {}) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/exco/order", requireAdmin, restoreOrgContext, (req, res) => {
    try {
      reorderExcoPositions(req.body?.ids);
      res.json({ positions: listExcoPositions() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/exco/:id", requireAdmin, restoreOrgContext, (req, res) => {
    try {
      deleteExcoPosition(req.params.id);
      res.json({ positions: listExcoPositions() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
}

module.exports = { registerExcoRoutes };
