abstract sig Workspace {}
one sig Frontend, Backend, Database, Testing extends Workspace {}
abstract sig Role {}
one sig Browser, Ingress, Api, Postgres, Initializer, Runner extends Role {}
one sig Graph {
  source, manifest: Workspace -> Workspace,
  runtime: Role -> Role
}
pred allowed[edges: Workspace -> Workspace] { edges in Backend->Database }
pred acyclic[edges: Workspace -> Workspace] { no iden & ^edges }
pred runtimeSafe[edges: Role -> Role] {
  edges in Browser->Ingress + Ingress->Api + Api->Postgres +
    Initializer->Postgres + Runner->Ingress + Runner->Api
  no (Browser->Postgres & ^(edges - (Ingress->Role + Role->Ingress)))
}
pred legal {
  Graph.source = Backend->Database
  Graph.manifest = Backend->Database
  Graph.runtime = Browser->Ingress + Ingress->Api + Api->Postgres +
    Initializer->Postgres + Runner->Api
}
assert BaselineBoundary { legal implies (allowed[Graph.source] and allowed[Graph.manifest]) }
assert BaselineAcyclic { legal implies (acyclic[Graph.source] and acyclic[Graph.manifest]) }
assert BaselineRuntime { legal implies runtimeSafe[Graph.runtime] }
assert RejectFrontend { Graph.source = Frontend->Database implies allowed[Graph.source] }
assert RejectCycle { Graph.source = Backend->Database + Database->Backend implies acyclic[Graph.source] }
assert RejectDatabaseBypass { Graph.runtime = Browser->Postgres implies runtimeSafe[Graph.runtime] }
legalTopology: run legal for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
legalWorkspaceBoundary: check BaselineBoundary for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
legalWorkspaceAcyclic: check BaselineAcyclic for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
legalRuntimePaths: check BaselineRuntime for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
forbiddenWorkspaceEdge: check RejectFrontend for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
workspaceCycle: check RejectCycle for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
forbiddenRuntimePath: check RejectDatabaseBypass for exactly 4 Workspace, exactly 6 Role, exactly 1 Graph
