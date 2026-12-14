import { Injectable } from '@nestjs/common';
import { JsonLogger, ServiceClient, required } from '@exo/common';

export interface ModelVersionTerms {
  id: string;
  model: string;
  version: string;
  calibrationPassed: boolean;
  trainedOn: { code: string; name: string; derivedExportAllowed: boolean; licence: { code: string } };
  parameters: { id: number; code: string; unit: string }[];
}

@Injectable()
export class CatalogClient {
  private readonly client = new ServiceClient('catalog', required('CATALOG_URL'), new JsonLogger('registry'));

  modelVersion(id: string): Promise<ModelVersionTerms> {
    return this.client.call<ModelVersionTerms>(`/model-versions/${id}`, { timeoutMs: 2000 });
  }
}
