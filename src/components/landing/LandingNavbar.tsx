import React, { useState } from 'react';
import { Store, LogIn, ArrowRight, Menu, X, ShieldCheck } from 'lucide-react';

interface LandingNavbarProps {
  onSignIn: () => void;
  onGetStarted: () => void;
}

export const LandingNavbar: React.FC<LandingNavbarProps> = ({ onSignIn, onGetStarted }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand Logo */}
        <div className="flex items-center gap-2.5 cursor-pointer" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          <div className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center font-bold text-base shadow-sm">
            MZ
          </div>
          <div>
            <span className="text-base font-bold tracking-tight text-slate-900 block">Medical Zen</span>
            <span className="text-[10px] font-semibold text-teal-700 tracking-wider uppercase block -mt-1">Pharmacy SaaS</span>
          </div>
        </div>

        {/* Desktop Nav Links */}
        <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
          <button type="button" onClick={() => scrollToSection('features')} className="hover:text-teal-700 transition">
            Features
          </button>
          <button type="button" onClick={() => scrollToSection('how-it-works')} className="hover:text-teal-700 transition">
            How It Works
          </button>
          <button type="button" onClick={() => scrollToSection('audience')} className="hover:text-teal-700 transition">
            Solutions
          </button>
          <button type="button" onClick={() => scrollToSection('pricing')} className="hover:text-teal-700 transition">
            Pricing
          </button>
          <button type="button" onClick={() => scrollToSection('faq')} className="hover:text-teal-700 transition">
            FAQ
          </button>
        </nav>

        {/* Action Buttons */}
        <div className="hidden md:flex items-center gap-3">
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 text-slate-700 hover:text-slate-900 text-sm font-semibold transition min-h-[40px] flex items-center gap-1.5"
          >
            <LogIn className="w-4 h-4 text-slate-500" />
            <span>Login</span>
          </button>
          <button
            type="button"
            onClick={onGetStarted}
            className="px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl shadow-sm transition flex items-center gap-1.5 min-h-[40px]"
          >
            <span>Get Started</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile Menu Toggle */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="md:hidden p-2 text-slate-700 hover:text-slate-900"
          aria-label="Toggle menu"
        >
          {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Mobile Dropdown Menu */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-white border-b border-slate-200 px-4 pt-2 pb-6 space-y-3 shadow-lg">
          <button
            type="button"
            onClick={() => scrollToSection('features')}
            className="block w-full text-left py-2 text-sm font-medium text-slate-700 hover:text-teal-700"
          >
            Features
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('how-it-works')}
            className="block w-full text-left py-2 text-sm font-medium text-slate-700 hover:text-teal-700"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('audience')}
            className="block w-full text-left py-2 text-sm font-medium text-slate-700 hover:text-teal-700"
          >
            Solutions
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('pricing')}
            className="block w-full text-left py-2 text-sm font-medium text-slate-700 hover:text-teal-700"
          >
            Pricing
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('faq')}
            className="block w-full text-left py-2 text-sm font-medium text-slate-700 hover:text-teal-700"
          >
            FAQ
          </button>
          <div className="pt-3 border-t border-slate-100 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={onSignIn}
              className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold rounded-xl text-center"
            >
              Login
            </button>
            <button
              type="button"
              onClick={onGetStarted}
              className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl text-center shadow-sm"
            >
              Get Started
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
