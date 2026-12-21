import SwiftUI

struct ReplySources: View {
    let context: ReplyContext?
    let onOpen: () -> Void
    @State private var showingDetails = false

    var body: some View {
        if let context, let snapshot = context.snapshot {
            Button {
                onOpen()
                showingDetails = true
            } label: {
                Label(
                    snapshot.hasGaps ? "Sources · Partial" : "Sources",
                    systemImage: snapshot.hasGaps ? "exclamationmark.circle" : "list.bullet.rectangle"
                )
                .font(.footnote.weight(.medium))
                .foregroundStyle(snapshot.hasGaps ? Color.orange : Color.cyan)
                .padding(.horizontal, 8)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Shows the workspace, revision and source times for this answer.")
            .sheet(isPresented: $showingDetails) {
                details(project: context.projectKey, snapshot: snapshot)
            }
        } else {
            Text(context == nil ? "No source details supplied" : "Source details could not be verified")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(8)
        }
    }

    private func details(project: String, snapshot: ReplyContext.Snapshot) -> some View {
        NavigationStack {
            List {
                Section {
                    LabeledContent("Workspace", value: project)
                    LabeledContent("Coverage", value: snapshot.hasGaps ? "Partial" : "No gaps reported")
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Revision")
                        Text(snapshot.revision)
                            .font(.footnote.monospaced())
                            .textSelection(.enabled)
                            .foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("These sources belong to this reply. Checked is when BobCore looked. Latest change is when a record changed. Times are local to your device.")
                }

                Section("Sources at the time of the answer") {
                    ForEach(ReplyContext.Snapshot.Name.allCases, id: \.self) { name in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(name.rawValue.capitalized).font(.headline)
                            if let source = snapshot.sources[name] {
                                Text(source.status == .available ? "Available" : "Unavailable")
                                if source.truncated {
                                    Text("Only some records were included").foregroundStyle(.orange)
                                }
                                timestamp("Checked", source.checkedAt)
                                timestamp("Latest change", source.latestChangeAt)
                            } else {
                                Text("Missing or unreadable details").foregroundStyle(.secondary)
                            }
                        }
                        .font(.subheadline)
                        .padding(.vertical, 4)
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            .navigationTitle("Answer sources")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { showingDetails = false }
                }
            }
        }
    }

    private func timestamp(_ label: String, _ date: Date?) -> some View {
        let value = date?.formatted(date: .abbreviated, time: .standard) ?? "Unknown"
        return Text("\(label) · \(value)").font(.footnote).foregroundStyle(.secondary)
    }
}
