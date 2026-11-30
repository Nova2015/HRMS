import AuthGuard from "../components/AuthGuard";
import WorkAssignmentsPanel from "./WorkAssignmentsPanel";

export default function WorkAssignmentsRoute() {
  return (
    <AuthGuard>
      <main className="min-h-screen px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-7xl">
          <WorkAssignmentsPanel />
        </div>
      </main>
    </AuthGuard>
  );
}
