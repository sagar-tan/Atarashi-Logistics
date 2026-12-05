/**
 * Admin review of driver Aadhaar and driving licence submissions. Admin role only (granted in SQL, never by a client).
 */
import type { FastifyInstance } from 'fastify';
import { driverVerificationRejectSchema, driverVerificationStatusSchema } from '@atarashi/domain';
import { adminQueueView } from '../lib/verification-view.js';
import { licenceExpired } from '../store/driver-verification.js';

interface DriverParams {
  driverId: string;
}

export async function adminRoutes(app: FastifyInstance) {
  const adminOnly = { preHandler: app.requireRole('admin') };
  const sla = () => app.config.reviewSlaHours;

  // Queue, oldest submission first, with waiting time and an overdue flag.
  app.get<{ Querystring: { status?: string } }>('/v1/admin/driver-verifications', adminOnly, async (request, reply) => {
    const parsed = driverVerificationStatusSchema.safeParse(request.query.status ?? 'pending_review');
    if (!parsed.success) return reply.status(400).send({ error: 'Unknown status filter' });
    const rows = await app.verifications.listByStatus(parsed.data);
    const now = app.now();
    return reply.send({
      review_sla_hours: sla(),
      items: rows.map((r) => adminQueueView(r, sla(), now)),
    });
  });

  // One submission plus short-lived links to the Aadhaar and licence images.
  app.get<{ Params: DriverParams }>('/v1/admin/driver-verifications/:driverId', adminOnly, async (request, reply) => {
    const record = await app.verifications.get(request.params.driverId);
    if (!record) return reply.status(404).send({ error: 'Driver verification not found' });
    const ttl = app.config.documentReadUrlTtlSeconds;
    const sign = (path: string | null) => (path ? app.documents.createReadUrl(path, ttl) : null);
    const [front, back, licenceFront, licenceBack] = await Promise.all([
      sign(record.aadhaar_front_path),
      sign(record.aadhaar_back_path),
      sign(record.licence_front_path),
      sign(record.licence_back_path),
    ]);
    return reply.send({
      ...adminQueueView(record, sla(), app.now()),
      documents: {
        aadhaar_front_url: front,
        aadhaar_back_url: back,
        licence_front_url: licenceFront,
        licence_back_url: licenceBack,
        expires_in_seconds: ttl,
      },
    });
  });

  app.post<{ Params: DriverParams }>(
    '/v1/admin/driver-verifications/:driverId/approve',
    adminOnly,
    async (request, reply) => {
      const adminId = request.user!.id;
      const { driverId } = request.params;
      if (driverId === adminId) return reply.status(403).send({ error: 'You cannot review your own verification' });

      const record = await app.verifications.get(driverId);
      if (!record) return reply.status(404).send({ error: 'Driver verification not found' });
      if (record.status !== 'pending_review') {
        return reply.status(409).send({ error: `Only pending submissions can be approved (status is '${record.status}')` });
      }
      if (!record.licence_front_path || !record.licence_back_path || !record.driving_licence_number) {
        return reply.status(409).send({ error: 'Submission has no driving licence. Reject and ask the driver to add it.' });
      }
      if (licenceExpired(record, app.now())) {
        return reply.status(409).send({ error: 'The driving licence has expired. Reject with a reason instead.' });
      }
      if (!record.vehicle_type || !record.vehicle_registration_number) {
        return reply.status(409).send({ error: 'Submission has no vehicle details' });
      }

      const claim = await app.verifications.claimVehicle(driverId, record.vehicle_type, record.vehicle_registration_number);
      if (!claim.ok) {
        return reply.status(409).send({
          error: 'This vehicle number is already registered to another driver. Reject with a reason instead.',
        });
      }

      const saved = await app.verifications.save({
        ...record,
        status: 'approved',
        rejection_reason: null,
        reviewed_at: new Date(app.now()).toISOString(),
        reviewed_by: adminId,
      });
      request.log.info({ driverId, adminId }, 'Driver verification approved');
      return reply.send(adminQueueView(saved, sla(), app.now()));
    }
  );

  app.post<{ Params: DriverParams }>(
    '/v1/admin/driver-verifications/:driverId/reject',
    adminOnly,
    async (request, reply) => {
      const parsed = driverVerificationRejectSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({ error: 'A rejection reason is required', details: parsed.error.issues });
      }
      const adminId = request.user!.id;
      const { driverId } = request.params;
      if (driverId === adminId) return reply.status(403).send({ error: 'You cannot review your own verification' });

      const record = await app.verifications.get(driverId);
      if (!record) return reply.status(404).send({ error: 'Driver verification not found' });
      // Approved drivers can also be revoked (rejected) if a problem is found later.
      if (record.status !== 'pending_review' && record.status !== 'approved') {
        return reply.status(409).send({ error: `Cannot reject a submission in status '${record.status}'` });
      }

      const saved = await app.verifications.save({
        ...record,
        status: 'rejected',
        rejection_reason: parsed.data.reason,
        reviewed_at: new Date(app.now()).toISOString(),
        reviewed_by: adminId,
      });
      request.log.info({ driverId, adminId }, 'Driver verification rejected');
      return reply.send(adminQueueView(saved, sla(), app.now()));
    }
  );
}
