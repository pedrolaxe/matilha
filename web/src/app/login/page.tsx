import { AsciiBackdrop } from "@/components/ascii-backdrop";
import { AuthLayout } from "@/components/brand";
import { LoginForm } from "./login-form";

// Página só do cliente (sessão em memória): nada a validar de navegação instantânea no servidor.
export const instant = false;

export default function LoginPage() {
  return (
    <AuthLayout backdrop={<AsciiBackdrop />}>
      <LoginForm />
    </AuthLayout>
  );
}
