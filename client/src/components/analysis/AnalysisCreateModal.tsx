/**
 * 阶段3(T1/P-CRUD-1)：手动导入分析记录弹窗。
 * 接通 P1-1 后端 POST /api/analysis（登记外部产出的分析结果，如离线脚本导出的矩阵 JSON）。
 * 必填（后端硬校验）：matrix（JSON 数组，可为 []）。
 */
import { useState } from 'react';
import { toast } from '../toastStore';
import { createAnalysis } from '../../services/api';
import { FormModal, formLabelStyle as label, formInputStyle as input, modalCancelBtnStyle, modalPrimaryBtnStyle } from '../shared/FormModal';

export function AnalysisCreateModal({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [matrixText, setMatrixText] = useState('[]');
  const [recommendations, setRecommendations] = useState('');

  const submit = async () => {
    let matrix: any[];
    try {
      matrix = JSON.parse(matrixText);
      if (!Array.isArray(matrix)) { toast.error('矩阵 JSON 必须是数组'); return; }
    } catch {
      toast.error('矩阵 JSON 解析失败，请检查格式');
      return;
    }
    setSaving(true);
    try {
      await createAnalysis({
        matrix,
        recommendations: recommendations.trim() || undefined,
      });
      toast.success('分析记录已导入');
      onCreated();
      onClose();
    } catch { /* toast handled by interceptor */ }
    finally { setSaving(false); }
  };

  return (
    <FormModal title="导入分析记录" width={560} onClose={onClose} footer={
      <>
        <button onClick={onClose} disabled={saving} style={modalCancelBtnStyle}>取消</button>
        <button onClick={submit} disabled={saving} style={modalPrimaryBtnStyle}>{saving ? '导入中…' : '导入'}</button>
      </>
    }>
      <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 12 }}>
        手动登记一条分析记录（例如离线脚本产出的矩阵）；如需系统实时计算，请使用「执行价格分析」按钮。
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>价格矩阵 JSON（数组）*</label>
        <textarea value={matrixText} onChange={e => setMatrixText(e.target.value)} rows={8}
                  style={{ ...input, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}
                  placeholder='[{"category":"...","brandPrices":{...}}]' />
      </div>
      <div>
        <label style={label}>建议（可选）</label>
        <textarea value={recommendations} onChange={e => setRecommendations(e.target.value)} rows={3} style={input} />
      </div>
    </FormModal>
  );
}
