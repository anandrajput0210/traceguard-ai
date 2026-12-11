function traceIdWhere(traceId) {
  return {
    OR: [
      { traceId },
      { payload: { path: ['traceIds'], array_contains: [traceId] } },
    ],
  };
}

/**
 * Finds exact trace matches and includes the linked incident summary.
 */
export async function listEvidence(prisma, { traceId } = {}) {
  const query = {
    where: traceId ? traceIdWhere(traceId) : {},
    include: { incident: { select: { id: true, title: true, status: true } } },
    orderBy: [{ timestamp: 'desc' }, { id: 'asc' }],
  };
  if (!traceId) query.take = 200;
  return prisma.evidenceItem.findMany(query);
}
