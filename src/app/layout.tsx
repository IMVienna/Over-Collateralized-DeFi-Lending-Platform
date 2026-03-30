import "./globals.css";
import Providers from "@/lib/providers";
import NavBar from "@/components/NavBar";  

export const metadata = {
  title: "DeFi Lending App",
  description: "A decentralized lending platform demo",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <NavBar />   
          {children}
        </Providers>
      </body>
    </html>
  );
}
