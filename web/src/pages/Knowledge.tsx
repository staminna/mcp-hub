import { useRef, useState } from "react";
import { api, type KnowledgeDoc } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { ConfirmButton, Empty, Loading, PageHeader, Spinner, Tag, fileSize } from "../components/ui.tsx";

/** What the knowledge base takes; the server checks again. */
const DOCUMENTS = ".pdf,.docx,.md,.txt";
const when = (at: string) => new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

/** The knowledge base: documents uploaded once, ticked on the agents that may read them (on Team). */
export function Knowledge() {
  const toast = useToast();
  const docs = useApi(api.knowledge, "Couldn't load the knowledge base");
  const [adding, setAdding] = useState(0);
  const picker = useRef<HTMLInputElement>(null);

  const add = async (picked: FileList) => {
    for (const file of Array.from(picked)) {
      setAdding((n) => n + 1);
      try {
        const doc = await api.addKnowledge(file);
        docs.setData((list) => [...(list ?? []), doc]);
        toast.success("Document added", doc.name);
      } catch (err) {
        toast.error(`Couldn't add ${file.name}`, (err as Error).message);
      } finally {
        setAdding((n) => n - 1);
      }
    }
    if (picker.current) picker.current.value = "";
  };

  const remove = async (doc: KnowledgeDoc) => {
    try {
      await api.removeKnowledge(doc.id);
      docs.setData((list) => (list ?? []).filter((d) => d.id !== doc.id));
      toast.success("Document removed", doc.name);
    } catch (err) {
      toast.error("Couldn't remove the document", (err as Error).message);
    }
  };

  if (!docs.data) return <Loading label="Loading the knowledge base…" />;

  const upload = (
    <>
      <input ref={picker} type="file" multiple hidden accept={DOCUMENTS} aria-label="Add documents"
        onChange={(e) => { if (e.target.files) void add(e.target.files); }} />
      <button className="btn btn-primary" disabled={adding > 0} onClick={() => picker.current?.click()}>{adding > 0 && <Spinner />} Add documents</button>
    </>
  );

  return (
    <div className="page page-wide">
      <PageHeader title="Knowledge"
        subtitle={<>Documents your agents can read: PDF, Word, Markdown and text, up to 25 MB each. Add one here, then tick it on an agent on the <a href="#/team">Team</a> page. They stay on this machine.</>}
        actions={upload} />
      {docs.data.length === 0 ? (
        <Empty title="No documents yet">Add a handbook, a brief or a spec, and the agents you tick it on read it when a task needs it.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="xray-table">
            <thead><tr><th>Document</th><th>Size</th><th>Added</th><th>Read by</th><th /></tr></thead>
            <tbody>
              {docs.data.map((d) => (
                <tr key={d.id}>
                  <td><a href={`/api/knowledge/${d.id}/file`} download={d.name}>{d.name}</a></td>
                  <td className="muted">{fileSize(d.size)}</td>
                  <td className="muted">{when(d.at)}</td>
                  <td>{d.usedBy.length === 0 ? <span className="muted">No agent yet</span> : <span className="row">{d.usedBy.map((a) => <Tag key={a}>@{a}</Tag>)}</span>}</td>
                  <td className="actions">
                    <ConfirmButton className="btn btn-danger btn-sm" confirmLabel={d.usedBy.length ? "Remove, and untick it on its agents" : "Remove"} label={`Remove ${d.name}`}
                      onConfirm={() => void remove(d)}>Remove</ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
