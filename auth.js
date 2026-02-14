// ============================================
// 🔐 Authentication Handler
// ============================================

(function() {
    'use strict';
    
    const AUTH_TOKEN_KEY = 'authToken';
    
    /**
     * Get auth token
     */
    function getAuthToken() {
        return localStorage.getItem(AUTH_TOKEN_KEY) || sessionStorage.getItem(AUTH_TOKEN_KEY);
    }
    
    /**
     * Set auth token
     */
    function setAuthToken(token, remember = false) {
        if (remember) {
            localStorage.setItem(AUTH_TOKEN_KEY, token);
        } else {
            sessionStorage.setItem(AUTH_TOKEN_KEY, token);
        }
    }
    
    /**
     * Clear auth token
     */
    function clearAuthToken() {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        sessionStorage.removeItem(AUTH_TOKEN_KEY);
    }
    
    /**
     * Check if authenticated
     */
    async function checkAuth() {
        const token = getAuthToken();
        
        if (!token) {
            redirectToLogin();
            return false;
        }
        
        try {
            const response = await fetch('/api/check-auth', {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            
            const data = await response.json();
            
            if (data.authenticated) {
                return true;
            } else {
                clearAuthToken();
                redirectToLogin();
                return false;
            }
        } catch (error) {
            console.error('Authentication check failed:', error);
            redirectToLogin();
            return false;
        }
    }
    
    /**
     * Redirect to login
     */
    function redirectToLogin() {
        if (window.location.pathname !== '/login.html') {
            window.location.href = '/login.html';
        }
    }
    
    /**
     * Logout
     */
    async function logout() {
        const token = getAuthToken();
        
        if (token) {
            try {
                await fetch('/api/logout', {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`
                    }
                });
            } catch (error) {
                console.error('Logout error:', error);
            }
        }
        
        clearAuthToken();
        window.location.href = '/login.html';
    }
    
    /**
     * Add auth token to fetch requests
     */
    const originalFetch = window.fetch;
    window.fetch = function(...args) {
        const token = getAuthToken();
        
        if (token && args[0].startsWith('/api/')) {
            if (!args[1]) {
                args[1] = {};
            }
            if (!args[1].headers) {
                args[1].headers = {};
            }
            args[1].headers['Authorization'] = `Bearer ${token}`;
        }
        
        return originalFetch.apply(this, args).then(response => {
            // Check for 401 Unauthorized
            if (response.status === 401) {
                clearAuthToken();
                redirectToLogin();
            }
            return response;
        });
    };
    
    // Expose to global
    window.Auth = {
        check: checkAuth,
        logout: logout,
        getToken: getAuthToken,
        setToken: setAuthToken
    };
    
    // Auto-check on page load (except login page)
    if (window.location.pathname !== '/login.html') {
        checkAuth();
    }
})();
