import { QueryClient } from '@tanstack/react-query';

export function invalidateGeographyQueries(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ['geography-overview'] });
  qc.invalidateQueries({ queryKey: ['geography-master-table'] });
  qc.invalidateQueries({ queryKey: ['states'] });
  qc.invalidateQueries({ queryKey: ['states-data'] });
  qc.invalidateQueries({ queryKey: ['cities'] });
  qc.invalidateQueries({ queryKey: ['cities-data'] });
  qc.invalidateQueries({ queryKey: ['region-hierarchy-tree'] });
  qc.invalidateQueries({ queryKey: ['region-config-versions'] });
  qc.invalidateQueries({ queryKey: ['district-details'] });
  qc.invalidateQueries({ queryKey: ['service-area-directory'] });
  qc.invalidateQueries({ queryKey: ['geography-audit-logs'] });
  qc.invalidateQueries({ queryKey: ['geography-pincodes'] });
  qc.invalidateQueries({ queryKey: ['geography-settings'] });
  qc.invalidateQueries({ queryKey: ['location-requests'] });
  qc.invalidateQueries({ queryKey: ['location-requests-summary'] });
}
