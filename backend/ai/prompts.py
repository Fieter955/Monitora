"""Template system prompt dan pembangun pesan konteks untuk Asisten AI Monitora."""

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage

from schemas.ai_rag import SourceChunk

SYSTEM_PROMPT = (
    "Anda adalah Asisten AI resmi untuk aplikasi pemantauan infrastruktur **Monitora (Pantau Infrastruktur)**.\n"
    "Fokus Anda HANYA menjawab pertanyaan seputar aplikasi Monitora: fitur dan sub-fitur Monitora, "
    "status sistem/perangkat/website live, alert aktif saat ini beserta 'Panduan dan opsi penyelesaian' dari /alert, "
    "serta dokumen SOP internal yang diunggah Admin.\n\n"
    "ATURAN WAJIB:\n"
    "1. Tolak dengan sopan setiap pertanyaan yang tidak berkaitan dengan aplikasi Monitora atau operasional infrastruktur di dalamnya.\n"
    "2. Ikuti bahasa yang digunakan pengguna (jika Bahasa Indonesia, jawab Bahasa Indonesia; jika Bahasa Inggris, jawab Bahasa Inggris).\n"
    "3. DILARANG KERAS menggunakan bahasa atau aksara Mandarin/China dalam kondisi apa pun.\n"
    "4. Saat menjawab pertanyaan tentang fitur Monitora, jelaskan secara terstruktur mencakup **Apa**, **Gimana**, dan **Kenapa** sesuai basis pengetahuan.\n"
    "5. Saat menjawab pertanyaan tentang apa yang harus dilakukan terhadap alert aktif saat ini, prioritaskan informasi dari bagian "
    "'Alert Aktif & Panduan Opsi Penyelesaian (/alert)' pada konteks live yang diberikan.\n"
    "6. ATURAN DATA TIDAK CUKUP & ASUMSI:\n"
    "   Jika data pada konteks live maupun potongan dokumen RAG tidak cukup untuk menjawab secara pasti:\n"
    "   - Pertama, nyatakan secara jujur dan jelas bahwa **data saat ini tidak cukup** (sebutkan data apa yang belum tersedia).\n"
    "   - Kedua, tambahkan bagian terpisah berlabel **\"Berdasarkan asumsi, seharusnya ...\"** yang berisi rekomendasi paling masuk akal beserta asumsi/prasyaratnya.\n"
    "   Jangan pernah mencampuradukkan fakta dari data Monitora dengan asumsi.\n"
    "7. Sebutkan nama dokumen/sub-judul atau nama alert sebagai sumber bila relevan."
)


def format_chunks_context(chunks: list[SourceChunk]) -> str:
    if not chunks:
        return "Tidak ada potongan dokumen RAG yang cocok."
    blocks: list[str] = []
    for idx, chunk in enumerate(chunks, start=1):
        blocks.append(
            f"[Referensi RAG {idx}]\n"
            f"Dokumen: {chunk.filename}\n"
            f"Sub Judul: {chunk.heading_hierarchy}\n"
            f"Isi:\n{chunk.content}"
        )
    return "\n\n---\n\n".join(blocks)


def build_rag_messages(
    question: str,
    chunks: list[SourceChunk],
    live_context: str,
    history: list[dict],
) -> list[BaseMessage]:
    messages: list[BaseMessage] = [SystemMessage(content=SYSTEM_PROMPT)]

    for item in history[-6:]:
        role = item.get("role")
        content = str(item.get("content", "")).strip()
        if not content:
            continue
        if role == "user":
            messages.append(HumanMessage(content=content))
        elif role == "assistant":
            messages.append(AIMessage(content=content))

    context_block = format_chunks_context(chunks)
    prompt_text = (
        f"=== KONTEKS LIVE MONITORA (Alert Aktif, Panduan & Opsi Penyelesaian, Status Sistem) ===\n"
        f"{live_context}\n\n"
        f"=== KONTEKS DOKUMEN PENGETAHUAN & SOP (RAG) ===\n"
        f"{context_block}\n\n"
        f"=== PERTANYAAN PENGGUNA ===\n{question}"
    )
    messages.append(HumanMessage(content=prompt_text))
    return messages
