import { Injectable } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { JsonLogger } from '@exo/common';

/**
 * Sends e-mails through SMTP. Locally the SMTP server is Mailpit (docker-compose), which keeps every message
 * in a web inbox instead of delivering it. Without SMTP_HOST the service cannot send mail and says so.
 */
@Injectable()
export class Mailer {
  private readonly logger = new JsonLogger('identity');
  private readonly transport: Transporter | null = process.env.SMTP_HOST
    ? createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 1025), secure: false })
    : null;

  get configured(): boolean {
    return this.transport !== null;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (!this.transport) throw new Error('SMTP is not configured');
    await this.transport.sendMail({ from: process.env.MAIL_FROM ?? 'Exo Retrieval <no-reply@exo.local>', to, subject, text });
    this.logger.write('info', 'e-mail sent', { subject });
  }
}
