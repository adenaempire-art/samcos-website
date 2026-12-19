function createApiTransitionGate() {
  return function apiTransitionGate(req, res) {
    return res.status(503).json({
      code: "API_TRANSITION_IN_PROGRESS",
      error: "SAMCOS API operations are temporarily unavailable during the approved architecture transition."
    });
  };
}

module.exports = { createApiTransitionGate };