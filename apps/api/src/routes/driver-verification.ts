/**
 * Driver-side verification: become a driver, upload Aadhaar and driving licence images, submit for review,
 * check status. Document images go straight to private storage through signed upload URLs; this API never proxies
 * or logs them, and only the last 4 Aadhaar digits are kept.
 */
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { driverDocumentKindSchema, driverVerificationSubmitSchema } from '@atarashi/domain';
import {
  canSubmitDocuments,
  documentPath,
  emptyVerification,
  indiaDate,
  isOwnDocumentPath,
} from '../store/driver-verification.js';
import { driverVerificationView } from '../lib/verification-view.js';

const uploadUrlSchema = z.object({
  kind: driverDocumentKindSchema,
  content_type: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
});

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function driverVerificationRoutes(app: FastifyInstance) {
  const driverOnly = { preHandler: app.requireRole('driver') };
  const sla = () => app.config.reviewSlaHours;

  // Any signed-in account can opt in to driving. The role alone grants nothing: the verification
  // gate (requireVerifiedDriver) is what unlocks jobs, and that needs an admin approval.
  app.post('/v1/driver/register', async (request, reply) => {
    const user = request.user!;
    await app.verifications.grantDriverRole(user.id);
    if (!user.roles.includes('driver')) user.roles.push('driver');
    let record = await app.verifications.get(user.id);
    if (!record) record = await app.verifications.save(emptyVerification(user.id));
    return reply.status(200).send(driverVerificationView(record, sla(), app.now()));
  });

  app.get('/v1/driver/verification', driverOnly, async (request, reply) => {
    const record = (await app.verifications.get(request.user!.id)) ?? emptyVerification(request.user!.id);
    return reply.send(driverVerificationView(record, sla(), app.now()));
  });

  app.post('/v1/driver/verification/upload-url', driverOnly, async (request, reply) => {
    const parsed = uploadUrlSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid upload request', details: parsed.error.issues });
    }
    const driverId = request.user!.id;
    const record = await app.verifications.get(driverId);
    const status = record?.status ?? 'not_submitted';
    if (!canSubmitDocuments(record, app.now())) {
      return reply.status(409).send({ error: `Documents cannot be changed while verification is '${status}'` });
    }
    const path = documentPath(driverId, parsed.data.kind, EXT[parsed.data.content_type], crypto.randomUUID());
    try {
      const upload = await app.documents.createUploadUrl(path);
      return reply.send(upload);
    } catch (err) {
      request.log.error({ err: (err as Error).message }, 'Signed upload URL failed');
      return reply.status(502).send({ error: 'Could not prepare the upload. Try again.' });
    }
  });

  app.post('/v1/driver/verification/submit', driverOnly, async (request, reply) => {
    const parsed = driverVerificationSubmitSchema.safeParse(request.body);
    if (!parsed.success) {
      // Do not echo the input back: it contains the Aadhaar number.
      return reply.status(400).send({
        error: 'Invalid verification details',
        details: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })),
      });
    }
    const driverId = request.user!.id;
    const input = parsed.data;

    if (
      !isOwnDocumentPath(driverId, 'aadhaar_front', input.aadhaar_front_path) ||
      !isOwnDocumentPath(driverId, 'aadhaar_back', input.aadhaar_back_path) ||
      !isOwnDocumentPath(driverId, 'licence_front', input.licence_front_path) ||
      !isOwnDocumentPath(driverId, 'licence_back', input.licence_back_path)
    ) {
      return reply.status(400).send({ error: 'Document paths must come from your own upload URLs' });
    }

    if (input.driving_licence_expiry < indiaDate(app.now())) {
      return reply
        .status(400)
        .send({ error: 'LicenceExpired', message: 'Your driving licence has expired. Renew it before applying.' });
    }

    const existing = (await app.verifications.get(driverId)) ?? emptyVerification(driverId);
    if (!canSubmitDocuments(existing, app.now())) {
      return reply.status(409).send({ error: `Verification is already '${existing.status}'` });
    }

    const saved = await app.verifications.save({
      ...existing,
      status: 'pending_review',
      full_name: input.full_name,
      aadhaar_last4: input.aadhaar_number.slice(-4),
      aadhaar_front_path: input.aadhaar_front_path,
      aadhaar_back_path: input.aadhaar_back_path,
      driving_licence_number: input.driving_licence_number,
      driving_licence_expiry: input.driving_licence_expiry,
      licence_front_path: input.licence_front_path,
      licence_back_path: input.licence_back_path,
      vehicle_type: input.vehicle_type,
      vehicle_registration_number: input.vehicle_registration_number,
      rejection_reason: null,
      submitted_at: new Date(app.now()).toISOString(),
      reviewed_at: null,
      reviewed_by: null,
    });
    return reply.status(200).send(driverVerificationView(saved, sla(), app.now()));
  });
}
